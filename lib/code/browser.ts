"use client";

/**
 * What there is to open in a project of Code, and whether it works.
 *
 * A plain page is opened from its files. Anything else is seen through its
 * server, which is started when it is not running.
 */

import { createAgentBrowser, type AgentBrowser, type PageSource, type RunningServer } from "@/lib/browser/agent";
import { realChrome } from "@/lib/computer/chrome";
import type { SiteAsk } from "@/lib/computer/words";
import { verifyArtifactInBrowser } from "@/lib/chat/artifact-verify-browser";
import { isExecutable } from "@/lib/chat/artifact-sandbox";
import { sayArtifactError } from "@/lib/chat/artifact-bridge";
import { classifyArtifactError } from "@/lib/chat/artifact-verify";
import { fileKind } from "@/lib/chat/file-kinds";
import { howItRuns } from "./project/run";
import type { ShellInfo } from "./tools/shells";

export interface ProjectPorts {
  files: () => Promise<ReadonlyMap<string, string>>;
  servers: () => RunningServer[];
  /** Commands run here. */
  commands: () => boolean;
  /** Starting the server needs nobody's yes, so it may be done just to look whether it works. */
  freely?: () => boolean;
  /** A server on the person's computer that Atlas did not start. */
  at?: (port: number) => Promise<RunningServer | null>;
  /** The project is a folder on the person's computer. */
  local?: boolean;
  /** Ask the person about a website. */
  permit?: (ask: SiteAsk) => Promise<boolean>;
  /** The dependencies are there already. */
  installed: (dir?: string) => Promise<boolean>;
  start: (command: string) => Promise<ShellInfo>;
  shell: (id: string) => { status: ShellInfo["status"]; tail: string } | null;
  /** What was started here and goes on running. */
  shells?: () => readonly ShellInfo[];
  read?: PageSource["read"];
}

/** What a page is made of. */
const VISIBLE = /\.(html?|css|scss|sass|less|jsx?|tsx?|mjs|vue|svelte|astro|svg|json)$/i;
/** A project with one of these has something to look at, whoever serves it. */
const LOOKS = /\.(html?|jsx|tsx|vue|svelte|astro|css|ejs|hbs|pug)$/i;
const ABOUT_PAGES = /\b(web|site|page|landing|html|css|app|ui|interface|front-?end|browser|button|form|layout|dashboard|game|react|vue|svelte|next|vite)\b/i;

/** Whether a browser helps with this at all: there is something to see, or there is about to be. */
export function hasSomethingToSee(paths: readonly string[], asked: string): boolean {
  return paths.some((p) => LOOKS.test(p)) || (ABOUT_PAGES.test(asked) && !paths.some((p) => /\.(py|go|rs|java|rb|php|c|cpp|cs)$/i.test(p)));
}

/** How long a server may take, with everything it has to install first. */
const START_MS = 180_000;
/** From saying that it is up until it can be reached. After that it will not be. */
const REACH_MS = 30_000;
const SAYS_UP = /(localhost|127\.0\.0\.1|0\.0\.0\.0):\d+|\blistening\b|\bready in\b/i;

export function sourceOf(p: ProjectPorts, signal?: AbortSignal): PageSource {
  return {
    files: p.files,
    entry(files) {
      const how = howItRuns(files);
      return how.kind === "page" ? how.entry : ([...files.keys()].find((f) => isExecutable(fileKind(f).kind)) ?? null);
    },
    read: p.read,
    server: {
      running: p.servers,
      at: p.at,
      needed: (files) => p.commands() && howItRuns(files).kind === "server",
      async start() {
        const how = howItRuns(await p.files());
        if (how.kind !== "server") return { error: "Nothing in this project starts a server. Its package.json needs a script called dev or start." };
        const had = new Set(p.servers().map((s) => s.port));
        // One that is up is not started twice: the second takes another port, and both work on the same files.
        const own = how.command.split("&& ").at(-1)!;
        const up = p.shells?.().find((x) => x.status === "running" && x.command.includes(own) && SAYS_UP.test(p.shell(x.id)?.tail ?? ""));
        let since: number | null = null;
        const shell = up ?? await p.start((await p.installed(how.dir)) ? how.command.replace("npm install && ", "") : how.command);
        for (const until = Date.now() + START_MS; Date.now() < until; ) {
          if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
          const s = p.servers().find((x) => !had.has(x.port));
          if (s) return s;
          const now = p.shell(shell.id);
          if (now && now.status !== "running") return { error: `The server did not start: \`${shell.command}\` ended.\n${now.tail.trim().slice(-1_500)}` };
          if (since === null && now && SAYS_UP.test(now.tail)) since = Date.now();
          if (since !== null && Date.now() - since > REACH_MS)
            return { error: `The server runs (${shell.id}, \`${shell.command}\`), but this browser cannot open it: the address it is shown at does not answer. Do not start it again. Check the rest without the browser, and tell the person that the page could not be opened here.` };
          await new Promise((r) => setTimeout(r, 250));
        }
        return { error: `The server did not answer within ${START_MS / 60_000} minutes.\n${(p.shell(shell.id)?.tail ?? "").trim().slice(-1_000)}` };
      },
    },
  };
}

export const browserFor = (projectId: string, p: ProjectPorts, signal: AbortSignal): AgentBrowser => createAgentBrowser(`code:${projectId}`, { ...sourceOf(p, signal), chrome: realChrome(`code:${projectId}`, p.permit, p.local) }, signal);

export interface PageCheck {
  /** What was done, in words. */
  command: string;
  pass: boolean;
  evidence: string;
}

/** What is worth going back to work for. That text could stand out more is not. */
const GRAVE = /hardly be seen|Nothing in the code answers|shows nothing/;

/**
 * Open what was changed, use it, and say what is wrong with it.
 *
 * Null when there is nothing to open, or nothing that is seen was changed.
 */
export async function tryPage(changed: readonly string[], browser: AgentBrowser, p: ProjectPorts, signal: AbortSignal): Promise<PageCheck | null> {
  if (!changed.some((f) => VISIBLE.test(f))) return null;
  const files = await p.files();
  const how = howItRuns(files);
  const list = (items: string[]) => items.slice(0, 8).map((e) => `- ${e}`).join("\n");

  if (how.kind === "page") {
    const page = changed.filter((f) => /\.html?$/i.test(f) && files.has(f));
    const entry = page.includes(how.entry) || !page.length ? how.entry : page[0];
    const type = fileKind(entry).kind;
    const r = await verifyArtifactInBrowser({ files: new Map(files), entry, artifact: { type, code: files.get(entry) ?? "" } }, window.location.origin);
    if (signal.aborted || !r) return null;
    return { command: `Opened and used ${entry}`, pass: !r.fatal.length, evidence: r.fatal.length ? list(r.fatal.map(sayArtifactError)) : "It opened, its fields and buttons were used, and nothing went wrong." };
  }
  if (how.kind !== "server" || !p.commands() || ![...files.keys()].some((f) => LOOKS.test(f))) return null;
  if (!p.servers().length && p.freely && !p.freely()) return null;
  const opened = await browser.open("/");
  if (signal.aborted) return null;
  const { errors, faults } = await browser.troubles();
  // One that answers with data and not with a page has nothing to look at.
  if (opened.isError && !errors.length) return /did not start|did not answer/.test(opened.content) ? { command: "Opened the page", pass: false, evidence: opened.content } : null;
  const bad = [...errors.filter((message) => classifyArtifactError({ kind: /^Uncaught/.test(message) ? "error" : "console", message }) === "fatal"), ...faults.filter((f) => GRAVE.test(f))];
  return { command: "Opened the page", pass: !bad.length, evidence: bad.length ? list(bad) : "It opened without an error." };
}
