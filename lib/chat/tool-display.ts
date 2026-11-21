/**
 * How a tool call reads in the transcript.
 *
 * A step used to show its raw name and JSON — `web_search {"search_query":…}`.
 * This turns a call into what a person would say it did ("Searched the web"),
 * what it did it to ("tcp congestion control"), and the one detail worth
 * showing when the step is opened: the sources it found, the code it ran and
 * what that printed, or the file it wrote. Pure, so every rule is testable.
 */
import { isMcpToolName } from "@/lib/mcp/protocol";
import { classify } from "@/lib/tools/spec";

export type StepIcon =
  | "search"
  | "code"
  | "file"
  | "memory"
  | "history"
  | "agents"
  | "skill"
  | "github"
  | "tasks"
  | "question"
  | "atlas"
  | "connector"
  | "tool";

export type StepStatus = "writing" | "running" | "done" | "error";

export type StepDetail =
  | { kind: "sources"; sources: { title: string; url: string; snippet: string }[] }
  | { kind: "code"; lang: string; code: string; output?: string }
  | { kind: "text"; text: string }
  | { kind: "json"; input: string; output?: string };

export interface StepView {
  icon: StepIcon;
  /** What happened, tense chosen by status: "Searching the web" / "Searched the web". */
  label: string;
  /** What it happened to, if anything short enough to show inline. */
  target?: string;
  detail: StepDetail;
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

function clip(s: string | undefined, n = 80): string | undefined {
  if (!s) return undefined;
  const flat = s.replace(/\s+/g, " ");
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
}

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

/** Present tense while running, past once done. */
function tense(status: StepStatus, running: string, done: string, failed?: string) {
  if (status === "error") return failed ?? `${done} (failed)`;
  return status === "done" ? done : running;
}

const FS_VERBS: Record<string, [string, string]> = {
  view: ["Reading", "Read"],
  list: ["Listing files", "Listed files"],
  create: ["Writing", "Wrote"],
  str_replace: ["Editing", "Edited"],
  insert: ["Editing", "Edited"],
  append: ["Appending to", "Appended to"],
  delete: ["Deleting", "Deleted"],
  rename: ["Renaming", "Renamed"],
  update: ["Editing", "Edited"],
  rewrite: ["Rewriting", "Rewrote"],
};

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
  const path = str(args.path) ?? str(args.new_path);
  const label = tense(status, path ? running : `${running} ${noun}`, path ? done : `${done} ${noun}`);
  const written = str(args.file_text) ?? str(args.code) ?? str(args.new_str) ?? str(args.content);
  const lang = path?.split(".").pop()?.toLowerCase() ?? "";
  return {
    icon,
    label,
    target: path,
    detail: written
      ? { kind: "code", lang, code: written, output: result }
      : { kind: "json", input: argsRaw ?? "", output: result },
  };
}

/**
 * The gate's refusals (`lib/agent-core/gate.ts`) say so in `display`. A call
 * that was never run did not fail, so it is labelled with the reason instead.
 */
const REFUSALS = new Set(["declined by user", "denied by policy", "blocked by hook"]);

export function describeToolCall(call: {
  name: string;
  arguments?: string;
  result?: string;
  status: StepStatus;
  /** The tool's short label for its outcome, when it gave one. */
  display?: string;
}): StepView {
  const view = describeRun(call);
  if (call.status === "error" && call.display && REFUSALS.has(call.display)) {
    return { ...view, label: `${classify(call.name).title}: ${call.display}` };
  }
  return view;
}

function describeRun(call: {
  name: string;
  arguments?: string;
  result?: string;
  status: StepStatus;
}): StepView {
  const { name, status, result } = call;
  const args = parseArgs(call.arguments);
  const json: StepDetail = { kind: "json", input: call.arguments ?? "", output: result };

  switch (name) {
    case "web_search": {
      const sources = parseSearchResult(result);
      return {
        icon: "search",
        label: tense(status, "Searching the web", "Searched the web"),
        target: clip(str(args.search_query) ?? str(args.query)),
        detail: sources.length ? { kind: "sources", sources } : json,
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
        label: tense(status, "Reading a page", "Read a page"),
        target: clip(target, 60),
        detail: result ? { kind: "text", text: result } : json,
      };
    }
    case "ask_user":
      return {
        icon: "question",
        label: tense(status, "Asking you", "Asked you"),
        target: clip(str(args.question)),
        detail: result ? { kind: "text", text: result } : json,
      };
    case "todo_write": {
      const todos = Array.isArray(args.todos) ? (args.todos as { status?: string; content?: string }[]) : [];
      const done = todos.filter((t) => t.status === "completed").length;
      return {
        icon: "tasks",
        label: tense(status, "Updating the checklist", "Updated the checklist"),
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
    case "run_python": {
      const code = str(args.code) ?? "";
      return {
        icon: "code",
        label: tense(status, "Running Python", "Ran Python"),
        target: clip(code.split("\n").find((l) => l.trim() && !l.trim().startsWith("#")), 60),
        detail: { kind: "code", lang: "python", code, output: result },
      };
    }
    case "workspace":
      return fsStep("file", "the workspace", args, status, call.arguments, result);
    case "artifact":
      return fsStep("file", "the artifact", args, status, call.arguments, result);
    case "memory":
      return fsStep("memory", "memory", args, status, call.arguments, result);
    case "search_past_chats":
      return {
        icon: "history",
        label: tense(status, "Searching past chats", "Searched past chats"),
        target: clip(str(args.search_query)),
        detail: result ? { kind: "text", text: result } : json,
      };
    case "recall_context":
      return {
        icon: "history",
        label: tense(status, "Recalling earlier turns", "Recalled earlier turns"),
        target: clip(str(args.search_query)),
        detail: result ? { kind: "text", text: result } : json,
      };
    case "read_project_file":
      return {
        icon: "file",
        label: tense(status, "Reading", "Read"),
        target: str(args.file_name),
        detail: result ? { kind: "text", text: result } : json,
      };
    case "list_project_files":
      return {
        icon: "file",
        label: tense(status, "Listing project files", "Listed project files"),
        detail: result ? { kind: "text", text: result } : json,
      };
    case "spawn_subagents": {
      const n = Array.isArray(args.tasks) ? args.tasks.length : 0;
      return {
        icon: "agents",
        label: tense(
          status,
          n ? `Running ${n} sub-agents` : "Running sub-agents",
          n ? `Ran ${n} sub-agents` : "Ran sub-agents",
        ),
        detail: result ? { kind: "text", text: result } : json,
      };
    }
    case "skill":
      return {
        icon: "skill",
        label: tense(status, "Loading skill", "Loaded skill"),
        target: str(args.skill_id),
        detail: json,
      };
    case "github":
      return {
        icon: "github",
        label: tense(status, "Reading GitHub", "Read GitHub"),
        target: [str(args.repo), str(args.path)].filter(Boolean).join("/") || undefined,
        detail: result ? { kind: "text", text: result } : json,
      };
    case "tasks":
      return {
        icon: "tasks",
        label: tense(status, "Updating the plan", "Updated the plan"),
        target: clip(str(args.goal) ?? str(args.step)),
        detail: json,
      };
  }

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
    return {
      icon: "atlas",
      label: tense(status, `Checking Atlas ${what}`, `Checked Atlas ${what}`),
      target: clip(firstString),
      detail: json,
    };
  }

  if (isMcpToolName(name)) {
    // mcp__server__tool → "server · tool"
    const [, server = "", ...rest] = name.split("__");
    return {
      icon: "connector",
      label: tense(status, `Using ${server}`, `Used ${server}`),
      target: rest.join("__").replace(/_/g, " ") || undefined,
      detail: json,
    };
  }

  return {
    icon: "tool",
    label: tense(status, `Running ${name}`, `Ran ${name}`),
    target: clip(Object.values(args).map(str).find(Boolean)),
    detail: json,
  };
}

/**
 * One line for a finished turn's steps, e.g. "Thought for 12s · searched the
 * web twice · ran Python". Counts like actions, in the order they first ran.
 */
export function summarizeSteps(
  steps:
    | { type: "thinking"; ms?: number }[]
    | { type: string; ms?: number; name?: string; status?: string; display?: string }[],
): string {
  let thinkingMs = 0;
  let thought = false;
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const s of steps as { type: string; ms?: number; name?: string; status?: string; display?: string }[]) {
    if (s.type === "thinking") {
      thought = true;
      thinkingMs += s.ms ?? 0;
    } else if (s.type === "tool" && s.name) {
      // A call the gate refused did not happen; the summary lists what did.
      if (s.status === "error" && s.display && REFUSALS.has(s.display)) continue;
      const label = describeToolCall({ name: s.name, status: "done" }).label;
      const key = label.charAt(0).toLowerCase() + label.slice(1);
      if (!counts.has(key)) order.push(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const times = (n: number) => (n === 1 ? "" : n === 2 ? " twice" : ` ${n} times`);
  const bits = order.map((k) => `${k}${times(counts.get(k)!)}`);
  if (thought) {
    const secs = Math.round(thinkingMs / 1000);
    bits.unshift(secs >= 1 ? `Thought for ${secs}s` : "Thought");
  }
  const line = bits.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
