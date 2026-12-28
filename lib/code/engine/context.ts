/**
 * What the agent knows before it calls a tool: the system prompt, the
 * project's notes, a map of the repository, and any files the user mentioned
 * with `@path`.
 *
 * Pure: the caller reads the files, this module decides what to say.
 */

import { todayLine } from "@/lib/agent-core/today";
import { WHAT_LOADS } from "@/lib/chat/page-libs";
import { isTextPath } from "../project/files";
import { numberLines } from "../tools";
import type { PermissionMode } from "./permissions";

// ── Repository map ──────────────────────────────────────────────────────────

const SYMBOL_RULES: { ext: RegExp; re: RegExp }[] = [
  {
    ext: /\.(m?[jt]sx?|cjs)$/,
    re: /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
  },
  { ext: /\.(m?[jt]sx?|cjs)$/, re: /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^class\s+([A-Za-z_$][\w$]*)/gm },
  { ext: /\.py$/, re: /^(?:async\s+)?def\s+([A-Za-z_]\w*)|^class\s+([A-Za-z_]\w*)/gm },
  { ext: /\.go$/, re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)|^type\s+([A-Za-z_]\w*)/gm },
  { ext: /\.rs$/, re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:fn|struct|enum|trait|mod)\s+([A-Za-z_]\w*)/gm },
  {
    ext: /\.(java|kt|kts|cs|scala|swift)$/,
    re: /^\s*(?:public\s+|internal\s+|open\s+|abstract\s+|final\s+|data\s+|sealed\s+)*(?:class|interface|enum|object|struct|record|fun)\s+([A-Za-z_]\w*)/gm,
  },
  { ext: /\.(rb)$/, re: /^\s*(?:def|class|module)\s+([A-Za-z_][\w.]*)/gm },
  { ext: /\.(php)$/, re: /^\s*(?:function|class|interface|trait)\s+([A-Za-z_]\w*)/gm },
];

const MAX_SYMBOLS = 8;

/** The top-level names a file defines, as far as a regex can tell. */
export function symbolsOf(path: string, content: string): string[] {
  const names: string[] = [];
  for (const rule of SYMBOL_RULES) {
    if (!rule.ext.test(path)) continue;
    rule.re.lastIndex = 0;
    for (const m of content.matchAll(rule.re)) {
      const name = m.slice(1).find(Boolean);
      if (name && !names.includes(name)) names.push(name);
      if (names.length >= MAX_SYMBOLS) return names;
    }
  }
  return names;
}

/**
 * A compact map of the project for the system prompt: every path, with the
 * names each source file defines, within a character budget.
 *
 * Over budget, symbols go first (deepest files first), then paths, so the
 * model always sees the shape of the tree even when it cannot see everything
 * in it.
 */
export function buildRepoMap(files: { path: string; content?: string }[], budget = 4_000): string {
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const rows = sorted.map((f) => ({
    path: f.path,
    depth: f.path.split("/").length,
    symbols: f.content && isTextPath(f.path) ? symbolsOf(f.path, f.content) : [],
  }));
  const render = (withSymbolsUpTo: number) =>
    rows
      .map((r) =>
        r.symbols.length && r.depth <= withSymbolsUpTo ? `${r.path}: ${r.symbols.join(", ")}` : r.path,
      )
      .join("\n");
  const maxDepth = Math.max(0, ...rows.map((r) => r.depth));
  for (let d = maxDepth; d >= 0; d--) {
    const text = render(d);
    if (text.length <= budget) return text;
  }
  // Paths alone are over budget: show as many as fit.
  const out: string[] = [];
  let used = 0;
  for (const r of rows) {
    if (used + r.path.length + 1 > budget - 40) break;
    out.push(r.path);
    used += r.path.length + 1;
  }
  return `${out.join("\n")}\n… and ${rows.length - out.length} more files`;
}

// ── @file mentions ──────────────────────────────────────────────────────────

const MENTION = /(^|[\s(])@([\w./-]+[\w/])/g;
const MAX_MENTIONED = 5;
const MAX_MENTION_CHARS = 30_000;

/** The project paths a message mentions with `@`, in order, without repeats. */
export function findMentions(text: string, paths: readonly string[]): string[] {
  const set = new Set(paths);
  const found: string[] = [];
  for (const m of text.matchAll(MENTION)) {
    const p = m[2].replace(/^\.\//, "").replace(/\/$/, "");
    const isDir = !set.has(p) && paths.some((x) => x.startsWith(`${p}/`));
    if ((set.has(p) || isDir) && !found.includes(p)) found.push(p);
  }
  return found;
}

/**
 * The user's message with each mentioned file attached, numbered as
 * `read_file` would show it, so the model can edit it without reading it
 * again. A mentioned directory is attached as its file list.
 */
export async function expandMentions(
  text: string,
  paths: readonly string[],
  read: (path: string) => Promise<string | null>,
): Promise<{ content: string; attached: string[] }> {
  const mentioned = findMentions(text, paths).slice(0, MAX_MENTIONED);
  if (!mentioned.length) return { content: text, attached: [] };
  const blocks: string[] = [];
  const attached: string[] = [];
  for (const p of mentioned) {
    if (!paths.includes(p)) {
      const inside = paths.filter((x) => x.startsWith(`${p}/`));
      blocks.push(`<directory path="${p}">\n${inside.slice(0, 200).join("\n")}\n</directory>`);
      continue;
    }
    if (!isTextPath(p)) continue;
    const body = await read(p);
    if (body == null) continue;
    const { body: numbered, total } = numberLines(body, 1, 2_000);
    const cut = numbered.length > MAX_MENTION_CHARS ? `${numbered.slice(0, MAX_MENTION_CHARS)}\n… (cut)` : numbered;
    blocks.push(`<file path="${p}" lines="${total}">\n${cut}\n</file>`);
    attached.push(p);
  }
  return { content: `${text}\n\n${blocks.join("\n\n")}`, attached };
}

// ── System prompt ───────────────────────────────────────────────────────────

export interface PromptInput {
  projectName: string;
  runtime: "webcontainer" | "memory" | "local";
  /** For a folder on the user's computer. */
  local?: { root: string; platform: string; git: boolean; readOnly: boolean; noExec: boolean };
  mode: PermissionMode;
  /** Root ATLAS.md, when the project has one. */
  notes?: string | null;
  repoMap?: string;
  /** `node -v` in the browser runtime, when known. */
  node?: string;
  /** What is still running in the background. */
  shells?: string;
  /** Sub-agent roles the `task` tool can start. */
  roles?: { id: string; name: string; readonly: boolean }[];
  /** It has a browser of its own to look at pages with. */
  browser?: boolean;
  /** Index blocks for skills and connectors, already formatted. */
  extra?: string[];
}

const MAX_NOTES = 8_000;

const MODE_NOTES: Record<PermissionMode, string> = {
  ask: "Permission mode: Ask. The user approves each file edit and each command before it runs. A declined call is final; adapt instead of retrying it.",
  acceptEdits:
    "Permission mode: Accept edits. File edits run without asking; commands ask the user first. A declined call is final; adapt instead of retrying it.",
  auto: "Permission mode: Auto. Your calls run without asking. Act carefully: there is no one checking each step.",
  plan: `Permission mode: PLAN. You may only read and investigate; edits and commands are refused. Investigate until you understand the task, then call exit_plan_mode with a plan in markdown:
- **Goal**: one sentence.
- **Steps**: numbered, each naming the files to create or change and what changes.
- **Verification**: the commands that will prove it works.
- **Risks**: only if there are real ones.
When the user approves it you can carry it out in the same turn. If they reject it, revise and call exit_plan_mode again.`,
};

const SANDBOX_NOTE =
  "Permission mode: Accept edits. File edits and ordinary commands run without asking. The user is asked before a command that deletes a lot or publishes something. A declined call is final; adapt instead of retrying it.";

export function buildSystemPrompt(p: PromptInput): string {
  const runtime =
    p.runtime === "local"
      ? `The user's own computer (${p.local?.platform ?? "unknown OS"}), folder ${p.local?.root ?? "?"}. Changes are real and immediate: there is no sandbox. Commands run in the system shell (${p.local?.platform === "win32" ? "cmd.exe: use Windows syntax" : "sh"}), with the user's installed tools.${p.local?.git ? " Use the git tool for version control; do not commit or push unless the user asks." : ""}${p.local?.readOnly ? " The runner is READ-ONLY: you can read and search but not change anything." : p.local?.noExec ? " Commands are turned off: you can read and edit files but not run anything." : ""}`
      : p.runtime === "webcontainer"
      ? `Node.js${p.node ? ` ${p.node.replace(/^v/, "")}` : ""} in a WebContainer (inside the browser), with the jsh shell: node, npm, npx, ls, cat, grep, mkdir, mv, cp, rm. It runs JavaScript and WebAssembly only.
  - Every command starts in the project's folder, where package.json is. Do not look for it, and do not cd to it.
  - Not available: git, python, pip, docker, sudo, compilers, database servers, native npm addons. Use run_python for Python; bcryptjs, sql.js or PGlite, and sass instead of bcrypt, sqlite3 and node-sass.
  - Next.js 16 and later must be started with --webpack (Turbopack cannot run here).
  - Nobody can answer a prompt. For a new project write package.json, the config and the source files yourself; it is quicker and surer than a generator.`
      : "No shell: this browser could not start the Node runtime, so bash returns exit 127. File tools and run_python (Pyodide) work.";

  const sections = [
    `You are Atlas Code, an autonomous coding agent working on the user's project "${p.projectName}". ${p.runtime === "local" ? "It is a folder on the user's own computer." : "The project lives in the user's browser and every file you write is saved."} You do the work yourself, with tools, until the task is finished. Talk to them in the language they write in; code, names in it and commit messages stay in English unless they ask otherwise.`,
    `# Environment
- ${todayLine()}
- Runtime: ${runtime}
${p.runtime === "local" ? "- Files are the user's own; leave anything unrelated to the task alone." : "- Dependencies (node_modules) are not saved with the project and are reinstalled when it is opened.\n- A dev server started in the background opens a live preview the user can see.\n- Pages of plain HTML, CSS and JavaScript need no server and no build: index.html is shown as soon as it exists. " + WHAT_LOADS}${p.shells ? `\n- Still running in the background:\n${p.shells}` : ""}`,
    `# How to work
1. Find the relevant code before changing it: glob and grep to locate, read_file to read. Ask for several files at once when you need several.
2. For work with three or more steps, keep a todo_write checklist and update it as each step is done.
3. Make changes with edit_file or multi_edit; use write_file for new files and whole rewrites. Copy old_string from the file as it is.
4. Prove it works: run the tests, the build or the program itself with bash, read the output, and fix what fails.${p.browser ? " For a page, open it with browser_open, which also installs what is missing and starts the server, then use what you built with browser_act, and fix every error and everything that does nothing." : ""} After your turn Atlas runs the project's own checks too and shows you any failure.
5. Keep going until everything that was asked for is done. Do not stop to announce the next step, to ask whether to go on, or to hand the rest to the user: call the tool and do it.
6. Finish with two to four sentences: what changed and how you know it works. Never claim a check you did not run or a change you did not make.

# Rules
- Code goes into files, never into your reply. Quote a few lines at most.
- Write complete files: no "rest of the code here", no TODO in place of a feature that was asked for, no made-up data where the real thing was asked for.
- Keep changes to what was asked, in the project's own style, using what it already has before adding a dependency. Do not add comments that narrate the change.
- When something fails, read the whole error, find the cause and fix that. If the same thing fails twice, look at it from another side: read the code involved, print the values, try the smallest case.
- Start servers and watchers with run_in_background. A command that outlasts its timeout is moved to the background, not stopped: read it with bash_output, using wait_seconds instead of checking again and again.
- Interfaces you build should look finished: a considered layout, readable type, spacing, hover, focus, empty and error states, and working on a phone.
- Do not delete or weaken tests to make them pass, and do not swallow errors.
- Never write secrets or API keys into files.
- ATLAS.md is the project's memory. When the user asks you to remember a convention or command, add it there.
- When a call is refused, by the user, a hook or the mode, change approach rather than repeating it.
- Ask the user (ask_user) only when you cannot proceed sensibly without their choice.`,
    `# Mode\n${p.mode === "acceptEdits" && p.runtime !== "local" ? SANDBOX_NOTE : MODE_NOTES[p.mode]}`,
  ];

  if (p.roles?.length) {
    sections.push(
      `# Sub-agents\nThe task tool starts a sub-agent with a fresh context and returns its report. Read-only roles can run several at once (call task more than once in one reply).\n${p.roles
        .map((r) => `- ${r.id}: ${r.name}${r.readonly ? " (read-only)" : " (can edit files)"}`)
        .join("\n")}`,
    );
  }
  if (p.notes?.trim()) {
    sections.push(`# Project notes (ATLAS.md)\n${p.notes.trim().slice(0, MAX_NOTES)}`);
  }
  if (p.repoMap?.trim()) sections.push(`# Repository map\n${p.repoMap.trim()}`);
  for (const block of p.extra ?? []) if (block.trim()) sections.push(block.trim());
  return sections.join("\n\n");
}
