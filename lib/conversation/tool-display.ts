/**
 * How a tool call reads in a conversation, in Chat and in Code.
 *
 * A step used to show its raw name and JSON — `web_search {"search_query":…}`.
 * This turns a call into what a person would say it did ("Searched the web"),
 * what it did it to ("tcp congestion control"), the one detail worth showing
 * when the step is opened, and what it adds to a summary of several steps
 * ("Read 3 files, edited app.js"). Pure, so every rule is testable.
 */
import { CUT_OFF } from "@/lib/agent-core/pick-up";
import { isMcpToolName } from "@/lib/mcp/protocol";
import { classify } from "@/lib/tools/spec";

export type StepIcon =
  | "search"
  | "code"
  | "file"
  | "edit"
  | "find"
  | "memory"
  | "history"
  | "agents"
  | "skill"
  | "github"
  | "git"
  | "browser"
  | "tasks"
  | "question"
  | "atlas"
  | "connector"
  | "tool";

export type StepStatus = "writing" | "running" | "done" | "error";

export type StepDetail =
  | { kind: "sources"; sources: { title: string; url: string; snippet: string }[]; /** Where they come from, when that is less than the whole web. */ note?: string }
  | { kind: "code"; lang: string; code: string; output?: string }
  | { kind: "edits"; edits: { before: string; after: string }[]; output?: string }
  | { kind: "text"; text: string }
  | { kind: "json"; input: string; output?: string };

/** What a call adds to "Read 3 files, ran a command". */
export interface Tally {
  /** Calls with the same key are counted together. */
  key: string;
  verb: string;
  /** Said when there are several, e.g. "files". Without it the verb says it all. */
  many?: string;
  /** Said when there is one: the file's name, or "a command". */
  one?: string;
}

export interface StepView {
  icon: StepIcon;
  /** What happened, tense chosen by status: "Searching the web" / "Searched the web". */
  label: string;
  /** What it happened to, if anything short enough to show inline. */
  target?: string;
  /** The target is code (a path, a command) rather than words. */
  mono?: boolean;
  detail: StepDetail;
  tally: Tally;
}

/** The string starting at `at` (just past its opening quote), and whether it was finished. */
function readString(raw: string, at: number): { value: string; done: boolean } {
  let end = at;
  while (end < raw.length && raw[end] !== '"') end += raw[end] === "\\" ? 2 : 1;
  const done = end < raw.length;
  let body = raw.slice(at, Math.min(end, raw.length));
  // A cut in the middle of an escape is not a string yet.
  if (!done) body = body.replace(/\\(u[0-9a-fA-F]{0,3})?$/, "");
  try {
    return { value: JSON.parse(`"${body}"`) as string, done };
  } catch {
    return { value: body, done };
  }
}

/**
 * A call's arguments, as far as they have been written.
 *
 * While a model is still writing a call its JSON is unfinished, which is most
 * of the time a large file takes: reading what is already there is what lets
 * the step say "Writing app.js, 120 lines" instead of nothing for a minute.
 */
export function readArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    const out: Record<string, unknown> = {};
    const key = /"([a-z_]+)"\s*:\s*"/gi;
    for (let m = key.exec(raw); m; m = key.exec(raw)) {
      const from = m.index + m[0].length;
      const { value, done } = readString(raw, from);
      // A path or a command cut short would name the wrong thing.
      if (done || LONG_FIELDS.has(m[1])) out[m[1]] ??= value;
      if (!done) break;
      let end = from;
      while (end < raw.length && raw[end] !== '"') end += raw[end] === "\\" ? 2 : 1;
      key.lastIndex = end + 1;
    }
    return out;
  }
}

const LONG_FIELDS = new Set(["content", "file_text", "append_text", "new_string", "new_str", "code", "html"]);

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function clip(s: string | undefined, n = 80): string | undefined {
  if (!s) return undefined;
  const flat = s.replace(/\s+/g, " ");
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
}

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const langOf = (path: string | undefined) => (path?.includes(".") ? (path.split(".").pop() ?? "").toLowerCase() : "");

/** `[1] Title\nurl\nsnippet` blocks, as `web_search` returns them. */
export function parseSearchResult(text: string | undefined) {
  if (!text) return [];
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const head = lines[0]?.match(/^\[(\d+)\]\s*(.*)$/);
    const url = lines[1]?.trim();
    if (!head || !url || !/^https?:\/\//.test(url)) continue;
    out.push({ title: head[2].trim() || url, url, snippet: lines.slice(2).join(" ").trim() });
  }
  return out;
}

/** "Writing" → "write". The regular ones only lose their ending. */
const IRREGULAR: Record<string, string> = {
  Choosing: "choose",
  Dragging: "drag",
  Deleting: "delete",
  Forgetting: "forget",
  Renaming: "rename",
  Rewriting: "rewrite",
  Running: "run",
  Saving: "save",
  Stopping: "stop",
  Typing: "type",
  Updating: "update",
  Using: "use",
  Writing: "write",
};

/** Present tense while running, past once done, and what did not happen when it failed. */
function tense(status: StepStatus, running: string, done: string) {
  if (status === "error") return `Could not ${running.replace(/^[A-Z][a-z]+/, (w) => IRREGULAR[w] ?? lower(w.replace(/ing$/, "")))}`;
  return status === "done" ? done : running;
}

/** A command that ended badly did run, so it is not something that "could not" be done. */
const ranOr = (status: StepStatus) => (status === "error" ? "Ran, with errors:" : status === "done" ? "Ran" : "Running");

const FS_VERBS: Record<string, [string, string]> = {
  view: ["Reading", "Read"],
  list: ["Listing files", "Listed files"],
  create: ["Writing", "Wrote"],
  str_replace: ["Editing", "Edited"],
  insert: ["Editing", "Edited"],
  append: ["Adding to", "Added to"],
  delete: ["Deleting", "Deleted"],
  rename: ["Renaming", "Renamed"],
  update: ["Editing", "Edited"],
  rewrite: ["Rewriting", "Rewrote"],
};

const fileTally = (done: string, path: string | undefined, fallback: string): Tally =>
  path
    ? { key: done, verb: lower(done), many: "files", one: baseName(path) }
    : { key: `${done} ${fallback}`, verb: `${lower(done)} ${fallback}` };

function fsStep(
  icon: StepIcon,
  noun: string,
  args: Record<string, unknown>,
  status: StepStatus,
  argsRaw: string | undefined,
  result: string | undefined,
): StepView {
  const command = str(args.command) ?? "view";
  const [running, done] = FS_VERBS[command] ?? ["Using", "Used"];
  // Where a file is stored is nothing to the reader: its name is.
  const path = (str(args.path) ?? str(args.new_path))?.replace(/^\/?workspace(\/|$)/, "") || undefined;
  const edits = command === "str_replace" ? editsOf(args) : [];
  const written = str(args.file_text) ?? str(args.append_text) ?? str(args.insert_text) ?? str(args.code) ?? str(args.new_str) ?? str(args.content);
  return {
    icon,
    label: tense(status, path ? running : `${running} ${noun}`, path ? done : `${done} ${noun}`),
    target: path,
    mono: !!path,
    detail: edits.length
      ? // That it was made is what the line above says.
        { kind: "edits", edits, output: status === "error" ? result : undefined }
      : written
        ? { kind: "code", lang: langOf(path), code: written, output: result }
        : { kind: "json", input: argsRaw ?? "", output: result },
    tally: fileTally(done, path, noun),
  };
}

/** What a call replaces with what: one pair of texts, or a list of them. */
function editsOf(args: Record<string, unknown>): { before: string; after: string }[] {
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return [args, ...(Array.isArray(args.edits) ? (args.edits as unknown[]) : [])].flatMap((e) => {
    const { old_str, new_str } = (e ?? {}) as Record<string, unknown>;
    return typeof old_str === "string" && old_str ? [{ before: old_str, after: text(new_str) }] : [];
  });
}

/** One of Code's file tools. */
function codeFile(
  status: StepStatus,
  verbs: [string, string],
  path: string | undefined,
  detail: StepDetail,
  icon: StepIcon = "edit",
): StepView {
  return {
    icon,
    label: tense(status, verbs[0], verbs[1]),
    target: path,
    mono: true,
    detail,
    tally: fileTally(verbs[1], path, "a file"),
  };
}

/**
 * The gate's refusals (`lib/agent-core/gate.ts`) say so in `display`. A call
 * that was never run did not fail, so it is labelled with the reason instead.
 */
const REFUSALS = new Set(["declined by user", "denied by policy", "blocked by hook"]);
export const wasRefused = (call: { status?: string; display?: string }) =>
  call.status === "error" && !!call.display && REFUSALS.has(call.display);

export interface ToolCallLike {
  name: string;
  arguments?: string;
  result?: string;
  status: StepStatus;
  /** The tool's short label for its outcome, when it gave one. */
  display?: string;
}

export function describeToolCall(call: ToolCallLike): StepView {
  const view = describeRun(call);
  if (wasRefused(call)) return { ...view, label: `${classify(call.name).title}: ${call.display}` };
  return view;
}

const COMMANDS = new Set(["bash", "git", "run_python"]);
const RAN: Pick<Tally, "key" | "verb" | "many"> = { key: "command", verb: "ran", many: "commands" };

/** Its work is done once the person has it before them, whether or not they were there to answer. */
const FOR_THE_PERSON = new Set(["ask_user", "exit_plan_mode"]);

function describeRun(call: ToolCallLike): StepView {
  const { name, result, display } = call;
  const status = result === CUT_OFF && FOR_THE_PERSON.has(name) ? "done" : call.status;
  const args = readArgs(call.arguments);
  const json: StepDetail = { kind: "json", input: call.arguments ?? "", output: result };
  const textOr = (text: string | undefined): StepDetail => (text ? { kind: "text", text } : json);
  const said = (running: string, done: string): Pick<StepView, "label" | "tally"> => ({
    label: tense(status, running, done),
    tally: { key: done, verb: lower(done) },
  });
  const path = str(args.path);

  switch (name) {
    // ── Code's own tools ──
    case "list_files":
      return { icon: "file", ...said("Looking through the files", "Looked through the files"), target: path, mono: true, detail: textOr(result) };
    case "read_file":
      return codeFile(status, ["Reading", "Read"], path, textOr(result), "file");
    case "write_file": {
      const content = typeof args.content === "string" ? args.content : "";
      return codeFile(status, ["Writing", "Wrote"], path, { kind: "code", lang: langOf(path), code: content, output: status === "error" ? result : undefined });
    }
    case "edit_file": {
      const to = typeof args.new_string === "string" ? args.new_string : "";
      return codeFile(status, ["Editing", "Edited"], path, status === "error" || !to ? json : { kind: "code", lang: langOf(path), code: to });
    }
    case "multi_edit":
      return codeFile(status, ["Editing", "Edited"], path, json);
    case "delete_file":
      return codeFile(status, ["Deleting", "Deleted"], path, textOr(result));
    case "glob":
      return { icon: "find", ...said("Finding files", "Found files"), target: str(args.pattern), mono: true, detail: textOr(result), tally: { key: "find", verb: "searched the code" } };
    case "grep":
      return { icon: "find", ...said("Searching the code", "Searched the code"), target: clip(str(args.pattern), 60), mono: true, detail: textOr(result), tally: { key: "find", verb: "searched the code" } };
    case "bash": {
      const command = str(args.command);
      // The model's own words for a command say more than the command does,
      // and the command itself is the first thing the opened step shows.
      const what = clip(str(args.description), 90);
      const short = !!command && command.length <= 28;
      return {
        icon: "code",
        label: what && !short ? (status === "error" ? `${what} (failed)` : what) : ranOr(status),
        target: what && !short ? undefined : clip(command, 90),
        mono: true,
        detail: { kind: "code", lang: "bash", code: command ?? "", output: result },
        tally: { ...RAN, one: short ? command : "a command" },
      };
    }
    case "bash_output":
      return { icon: "code", ...said("Checking a running command", "Checked a running command"), detail: textOr(result) };
    case "kill_shell":
      return { icon: "code", ...said("Stopping a command", "Stopped a command"), detail: textOr(result) };
    case "git": {
      const list = Array.isArray(args.args) ? args.args.map(String) : [];
      const command = `git ${list.join(" ")}`.trim();
      return {
        icon: "git",
        label: ranOr(status),
        target: clip(command, 90),
        mono: true,
        detail: { kind: "code", lang: "bash", code: command, output: result },
        tally: { ...RAN, one: clip(`git ${list[0] ?? ""}`.trim(), 28) },
      };
    }
    case "task": {
      const what = clip(str(args.description) ?? str(args.prompt), 80);
      return {
        icon: "agents",
        label: status === "error" ? "Helper could not finish" : status === "done" ? "Helper finished" : "Helper working",
        target: what,
        detail: textOr(result),
        tally: { key: "agents", verb: "used", many: "helpers", one: "a helper" },
      };
    }
    case "exit_plan_mode":
      return {
        icon: "tasks",
        ...said("Writing the plan", display === "approved" ? "You approved the plan" : display === "sent back" || display === "not approved" ? "You asked for changes to the plan" : "Wrote the plan"),
        detail: textOr(str(args.plan)),
      };

    // ── The web ──
    case "web_search": {
      const sources = parseSearchResult(result);
      return {
        icon: "search",
        ...said("Searching the web", "Searched the web"),
        target: clip(str(args.search_query) ?? str(args.query)),
        detail: sources.length ? { kind: "sources", sources, note: /^Note: (.+?\.) Say in/.exec(result ?? "")?.[1] } : json,
      };
    }
    case "web_fetch": {
      const url = str(args.url) ?? "";
      let target = url;
      try {
        const u = new URL(url);
        target = u.hostname.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname);
      } catch {
        /* show it as written */
      }
      return {
        icon: "search",
        ...said("Reading a page", "Read a page"),
        target: clip(target, 60),
        detail: textOr(result),
        tally: { key: "page", verb: "read", many: "pages", one: "a page" },
      };
    }

    // ── The conversation itself ──
    case "ask_user":
      return { icon: "question", ...said("Asking you", "Asked you"), target: clip(str(args.question)), detail: textOr(result) };
    case "todo_write": {
      const todos = Array.isArray(args.todos) ? (args.todos as { status?: string; content?: string }[]) : [];
      const done = todos.filter((t) => t.status === "completed").length;
      return {
        icon: "tasks",
        ...said("Updating the checklist", "Updated the checklist"),
        target: todos.length ? `${done} of ${todos.length} done` : undefined,
        detail: todos.length
          ? {
              kind: "text",
              text: todos
                .map((t) => `${t.status === "completed" ? "✓" : t.status === "in_progress" ? "→" : "○"} ${t.content ?? ""}`)
                .join("\n"),
            }
          : json,
      };
    }
    case "tasks":
      return { icon: "tasks", ...said("Updating the plan", "Updated the plan"), target: clip(str(args.goal) ?? str(args.step)), detail: json };

    // ── Chat's tools ──
    case "run_python": {
      const code = str(args.code) ?? "";
      return {
        icon: "code",
        ...said("Running Python", "Ran Python"),
        ...(status === "error" ? { label: "Ran Python with an error" } : {}),
        target: clip(code.split("\n").find((l) => l.trim() && !l.trim().startsWith("#")), 60),
        mono: true,
        detail: { kind: "code", lang: "python", code, output: result },
      };
    }
    case "workspace":
      return fsStep("file", "the files", args, status, call.arguments, result);
    // From before a chat had one tool for its files. Old replies still show it.
    case "artifact":
      return fsStep("edit", "the page", args, status, call.arguments, result);
    case "memory": {
      // Its notes are files to the model. To the person they are what it remembers.
      const command = str(args.command) ?? "view";
      const [running, done] = command === "view" ? ["Checking what it remembers", "Checked what it remembers"] : command === "delete" ? ["Forgetting something", "Forgot something"] : ["Saving to memory", "Saved to memory"];
      return { ...fsStep("memory", "memory", args, status, call.arguments, result), label: tense(status, running, done), target: undefined, mono: false, tally: { key: `memory:${done}`, verb: done.charAt(0).toLowerCase() + done.slice(1) } };
    }
    case "search_past_chats":
      return { icon: "history", ...said("Searching past chats", "Searched past chats"), target: clip(str(args.search_query)), detail: textOr(result) };
    case "recall_context":
      return { icon: "history", ...said("Recalling earlier turns", "Recalled earlier turns"), target: clip(str(args.search_query)), detail: textOr(result) };
    // The second name of each is from before they also read what is attached.
    case "read_document":
    case "read_project_file":
      return codeFile(status, ["Reading", "Read"], str(args.file_name), textOr(result), "file");
    case "search_documents":
    case "search_project_files":
      return { icon: "file", ...said("Searching the files", "Searched the files"), target: clip(str(args.search_query)), detail: textOr(result) };
    case "look_at_page":
      return { icon: "file", ...said("Looking at a page", "Looked at a page"), target: `${str(args.file_name) ?? ""}${args.page ? `, page ${args.page}` : ""}`, detail: textOr(result) };
    case "list_project_files":
      return { icon: "file", ...said("Listing project files", "Listed project files"), detail: textOr(result) };
    case "spawn_subagents": {
      const n = Array.isArray(args.tasks) ? args.tasks.length : 0;
      return {
        icon: "agents",
        label: tense(status, n ? `Using ${n} helpers` : "Using helpers", n ? `Used ${n} helpers` : "Used helpers"),
        detail: textOr(result),
        tally: { key: "agents", verb: "used helpers" },
      };
    }
    case "skill":
      return { icon: "skill", ...said("Loading a skill", "Loaded a skill"), target: str(args.skill_id), detail: json };
    case "github":
      return { icon: "github", ...said("Reading GitHub", "Read GitHub"), target: [str(args.repo), path].filter(Boolean).join("/") || undefined, mono: true, detail: textOr(result) };
  }

  if (name.startsWith("browser_")) return browserStep(name, args, status, textOr(result));

  if (name.startsWith("atlas_")) {
    const what = name.slice("atlas_".length);
    // The query when there is one; `action` ("search") says how, not what.
    const firstString =
      str(args.query) ??
      str(args.q) ??
      str(args.model) ??
      str(args.id) ??
      str(args.page) ??
      Object.entries(args)
        .filter(([k]) => k !== "action" && k !== "command")
        .map(([, v]) => str(v))
        .find(Boolean);
    return { icon: "atlas", ...said(`Checking Atlas ${what}`, `Checked Atlas ${what}`), target: clip(firstString), detail: json };
  }

  if (isMcpToolName(name)) {
    // mcp__server__tool → "server · tool"
    const [, server = "", ...rest] = name.split("__");
    return {
      icon: "connector",
      ...said(`Using ${server}`, `Used ${server}`),
      target: rest.join("__").replace(/_/g, " ") || undefined,
      detail: json,
    };
  }

  return {
    icon: "tool",
    ...said(`Running ${name}`, `Ran ${name}`),
    target: clip(Object.values(args).map(str).find(Boolean)),
    detail: json,
  };
}

const ACTS: Record<string, [string, string]> = {
  click: ["Pressing", "Pressed"],
  type: ["Typing into", "Typed into"],
  key: ["Pressing", "Pressed"],
  press: ["Pressing the key", "Pressed the key"],
  scroll: ["Scrolling", "Scrolled"],
  select: ["Choosing in", "Chose in"],
  hover: ["Pointing at", "Pointed at"],
  drag: ["Dragging", "Dragged"],
  wait: ["Waiting", "Waited"],
};

/** What was used, by its name instead of its mark: the answer names it, last of what it quotes. */
function usedThing(answer: string): string | undefined {
  const line = /^(?:Pressed|Wrote|Chose|Moved|Dragged|Scrolled to) .*$/m.exec(answer)?.[0];
  return line && [...line.matchAll(/"([^"]+)"/g)].at(-1)?.[1];
}

function browserStep(name: string, args: Record<string, unknown>, status: StepStatus, detail: StepDetail): StepView {
  const tally: Tally = { key: "browser", verb: "used the browser" };
  if (name === "browser_open")
    return { icon: "browser", label: tense(status, "Opening", "Opened"), target: clip(str(args.page) ?? str(args.url), 60) ?? "the start page", detail, tally };
  if (name === "browser_act") {
    const verbs = ACTS[str(args.action) ?? ""] ?? ["Using the page", "Used the page"];
    return { icon: "browser", label: tense(status, verbs[0], verbs[1]), target: clip((args.action === "press" ? str(args.text) : undefined) ?? (detail.kind === "text" ? usedThing(detail.text) : undefined) ?? str(args.target) ?? str(args.element) ?? str(args.key) ?? str(args.ref) ?? str(args.text), 60), detail, tally };
  }
  if (name === "browser_eval")
    return { icon: "browser", label: tense(status, "Running code in the page", "Ran code in the page"), detail: { kind: "code", lang: "js", code: str(args.code) ?? "", output: detail.kind === "text" ? detail.text : undefined }, tally };
  const what = args.console === true ? "console" : str(args.what);
  const seen = what === "console" ? "the console" : what === "network" ? "the network log" : "the page";
  return { icon: "browser", label: tense(status, `Checking ${seen}`, `Checked ${seen}`), target: clip(str(args.find), 60), detail, tally };
}

/**
 * Several calls as one line: "Read 3 files, edited app.js, ran 2 commands".
 * Like actions are counted together, in the order they first ran. A call that
 * was refused or failed did not do what it says, so it is not in the line. A
 * command did run, however it ended.
 */
export function summarizeCalls(calls: readonly { name: string; arguments?: string; status?: string; display?: string }[]): string {
  const order: Tally[] = [];
  const seen = new Map<string, { calls: number; what: Set<string>; worked: boolean }>();
  for (const c of calls) {
    if (wasRefused(c) || (c.status === "error" && !COMMANDS.has(c.name))) continue;
    const { tally } = describeToolCall({ name: c.name, arguments: c.arguments, status: "done" });
    const at = seen.get(tally.key);
    if (at) at.calls++;
    else {
      order.push(tally);
      seen.set(tally.key, { calls: 1, what: new Set(), worked: false });
    }
    // A command that says no has still done its work, such as a test that fails. A script that breaks off has not.
    if (c.name !== "run_python" || c.status !== "error") seen.get(tally.key)!.worked = true;
    if (tally.one) seen.get(tally.key)!.what.add(tally.one);
  }
  const line = order
    .map((t) => {
      const { calls: n, what, worked } = seen.get(t.key)!;
      if (!worked) return `${t.verb} with ${n === 1 ? "an error" : "errors"}`;
      // Three edits of one file are one file edited.
      if (t.many === "files" && what.size) return what.size === 1 ? `${t.verb} ${[...what][0]}` : `${t.verb} ${what.size} files`;
      if (t.many) return n === 1 ? `${t.verb} ${t.one ?? t.many}` : `${t.verb} ${n} ${t.many}`;
      return t.verb;
    })
    .join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Lines of a file the model has written so far, for a step still being written. */
export function linesWritten(raw: string | undefined): number {
  const args = readArgs(raw);
  const text = args.content ?? args.file_text ?? args.append_text ?? args.new_string ?? args.new_str ?? args.code;
  return typeof text === "string" && text ? text.split("\n").length : 0;
}
