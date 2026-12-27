/**
 * A call waiting for a yes, in words: what it would do, and what "always"
 * would let through from then on. Pure.
 */
import { describeSiteAsk, type SiteAsk } from "@/lib/computer/words";
import { alwaysAsks, commandRules, isSecretPath } from "./engine/permissions";
import { publishes } from "./tools/commands";

export interface ApprovalText {
  title: string;
  /** The command or the content, shown as it is. */
  detail?: string;
  note?: string;
  /** Missing where "always" is not offered. */
  always?: string;
}

const ALWAYS: Record<string, string> = {
  write_file: "Always allow new files",
  edit_file: "Always allow edits",
  multi_edit: "Always allow edits",
  delete_file: "Always allow deleting files",
  run_python: "Always allow Python",
  task: "Always allow sub-agents",
  web_search: "Always allow web search",
  web_fetch: "Always allow reading web pages",
};

const clip = (s: string, max = 1_500) => (s.length > max ? `${s.slice(0, max)}\n…` : s);

/** "npm install", "npm test" from the rules an "always" would add. */
export function commandFamilies(command: string): string[] {
  return commandRules(command).map((r) => r.slice("bash(".length, r.endsWith(":*)") ? -3 : -1));
}

/** `local`: the project is a folder on the person's own computer. */
export function describeApproval(call: { name: string; args: string }, local = false): ApprovalText {
  const said = describe(call);
  // A yes for all time is not on offer where the next one is asked for all the same.
  return alwaysAsks(call.name, call.args, local) ? { ...said, always: undefined } : said;
}

function describe(call: { name: string; args: string }): ApprovalText {
  let a: Record<string, unknown> = {};
  try {
    const v = JSON.parse(call.args);
    if (v && typeof v === "object") a = v;
  } catch {
    return { title: `Allow ${call.name}?`, detail: clip(call.args) || undefined };
  }
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const always = ALWAYS[call.name];
  switch (call.name) {
    case "chrome":
      return describeSiteAsk(a as unknown as SiteAsk);
    case "read_file":
    case "grep": {
      const path = [str("path"), str("glob")].find(isSecretPath) ?? str("path");
      return { title: `Let Atlas read ${path || "these files"}?`, note: isSecretPath(path) ? "It may hold passwords or keys. What is read goes to the model." : undefined, always: "Always allow this" };
    }
    case "bash": {
      const families = commandFamilies(str("command"));
      return {
        title: str("description") ? `${str("description").replace(/[.\s]+$/, "")}?` : "Run this command?",
        detail: clip(str("command")),
        note: publishes(str("command")) ? "This puts something where other people can see it." : undefined,
        always: families.length && families.length <= 3 ? `Always allow ${families.join(", ")}` : undefined,
      };
    }
    case "git": {
      const args = Array.isArray(a.args) ? a.args.map(String) : [];
      const push = args[0] === "push";
      return {
        title: push ? "Push to the remote?" : `Run git ${args[0] ?? ""}?`,
        detail: `git ${args.join(" ")}`,
        note: push ? "This publishes commits where other people can see them." : undefined,
        always: push ? undefined : "Always allow git, except push",
      };
    }
    case "write_file":
      return { title: `Write ${str("path")}?`, detail: clip(str("content")), always };
    case "edit_file":
      return { title: `Edit ${str("path")}?`, detail: clip(`- ${str("old_string").replace(/\n/g, "\n- ")}\n+ ${str("new_string").replace(/\n/g, "\n+ ")}`), always };
    case "multi_edit": {
      const n = Array.isArray(a.edits) ? a.edits.length : 0;
      return { title: `Edit ${str("path")}?`, detail: n ? `${n} change${n === 1 ? "" : "s"}` : undefined, always };
    }
    case "delete_file":
      return { title: `Delete ${str("path")}?`, always };
    case "run_python":
      return { title: "Run this Python?", detail: clip(str("code")), always };
    case "task":
      return { title: `Start a sub-agent${str("description") ? ` to ${str("description").charAt(0).toLowerCase()}${str("description").slice(1)}` : ""}?`, detail: clip(str("prompt")), always };
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(call.name);
      return {
        title: mcp ? `Use ${mcp[2].replace(/_/g, " ")} from ${mcp[1]}?` : `Use ${call.name.replace(/_/g, " ")}?`,
        detail: Object.keys(a).length ? clip(JSON.stringify(a, null, 2)) : undefined,
        always: always ?? "Always allow this",
      };
    }
  }
}
