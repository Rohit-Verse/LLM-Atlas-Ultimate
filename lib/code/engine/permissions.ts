/**
 * Who decides whether an agent tool call runs: the permission mode, then any
 * per-tool override, then the hooks.
 *
 * Four modes, as in Claude Code:
 *  - **ask**: reads run; every edit and every command asks first.
 *  - **acceptEdits**: reads and file edits run; commands ask.
 *  - **plan**: reads only. Anything else is refused with an instruction to
 *    finish the plan and call `exit_plan_mode`, which asks the user to approve.
 *  - **auto**: everything runs. Hooks and per-tool "deny" still apply.
 *
 * A per-tool override (allow / ask / deny) beats the mode, except that plan
 * mode can never be loosened by one: an "allow" on `write_file` must not let a
 * planning run edit files.
 *
 * Hooks are user rules around calls: a pre-hook whose pattern matches a call's
 * arguments blocks it; a post-hook runs a command after a matching call
 * succeeds and shows the model its output.
 *
 * Pure.
 */

export type PermissionMode = "ask" | "acceptEdits" | "plan" | "auto";

export const PERMISSION_MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "ask", label: "Ask", hint: "Asks before every edit and command" },
  { id: "acceptEdits", label: "Accept edits", hint: "Edits files freely, asks before commands" },
  { id: "plan", label: "Plan", hint: "Reads and plans; changes nothing until you approve" },
  { id: "auto", label: "Auto", hint: "Runs everything without asking" },
];

export type PolicyDecision = "allow" | "ask" | "deny";

/** Per-tool overrides. A tool absent from the map follows the mode. */
export type ToolPolicy = Record<string, PolicyDecision>;

/** What a call does, which is what the mode is about. */
export type CallKind = "read" | "edit" | "exec";

const READ = new Set([
  "list_files",
  "read_file",
  "glob",
  "grep",
  "bash_output",
  "todo_write",
  "ask_user",
  "exit_plan_mode",
  "web_search",
  "web_fetch",
  "skill",
]);
const EDIT = new Set(["write_file", "edit_file", "multi_edit", "delete_file"]);

/**
 * The kind of a call. `task` is a read when its sub-agent is read-only, which
 * the caller knows from the role; connector tools are classed by their own
 * bridge, which asks the user itself, so they count as reads here.
 */
export function callKind(name: string, opts: { taskReadOnly?: boolean } = {}): CallKind {
  if (READ.has(name)) return "read";
  if (EDIT.has(name)) return "edit";
  if (name === "task") return opts.taskReadOnly === false ? "exec" : "read";
  if (name.startsWith("mcp__")) return "read";
  return "exec";
}

export type Verdict = PolicyDecision | "plan";

/**
 * The decision for one call. `"plan"` is a refusal with its own message: the
 * call is not forbidden, only early.
 */
export function decide(
  mode: PermissionMode,
  name: string,
  policy: ToolPolicy = {},
  opts: { taskReadOnly?: boolean } = {},
): Verdict {
  const kind = callKind(name, opts);
  const override = policy[name];
  if (override === "deny") return "deny";
  if (mode === "plan" && kind !== "read") return "plan";
  if (override) return override;
  if (kind === "read" || mode === "auto") return "allow";
  if (mode === "acceptEdits") return kind === "edit" ? "allow" : "ask";
  return "ask";
}

export const PLAN_MODE_REFUSAL =
  "You are in plan mode, so this call was not run: nothing may change until the user approves a plan. " +
  "Keep investigating with read-only tools, then call exit_plan_mode with your plan.";

// ── Hooks ───────────────────────────────────────────────────────────────────

export interface Hook {
  id: string;
  enabled: boolean;
  event: "pre" | "post";
  /** Regex over the tool name, e.g. "write_file|edit_file" or ".*". */
  toolMatch: string;
  /** pre: regex over the call's raw JSON arguments. A match blocks the call. */
  pattern?: string;
  /** post: a shell command run in the workspace after the call succeeds. */
  run?: string;
}

/** Tools the settings dialog lists for overrides, in display order. */
export const POLICY_TOOLS = [
  "read_file",
  "glob",
  "grep",
  "write_file",
  "edit_file",
  "multi_edit",
  "delete_file",
  "bash",
  "run_python",
  "task",
  "web_search",
  "web_fetch",
] as const;

export const DEFAULT_HOOKS: Hook[] = [
  {
    id: "guard-destructive",
    enabled: true,
    event: "pre",
    toolMatch: "bash",
    pattern: "rm\\s+-rf\\s+(/|~|\\*)|--force|curl[^|]*\\|\\s*(?:ba)?sh|wget[^|]*\\|\\s*(?:ba)?sh",
  },
  // Never delete a failing test to go green, never silence errors with an empty catch.
  {
    id: "guard-test-deletion",
    enabled: true,
    event: "pre",
    toolMatch: "delete_file",
    pattern: "\\.(test|spec)\\.[jt]sx?|(^|[\\\\/\"])test[s]?\\.js|_test\\.py|test_[^\"]*\\.py",
  },
  {
    id: "guard-empty-catch",
    enabled: true,
    event: "pre",
    toolMatch: "write_file|edit_file|multi_edit",
    pattern: "catch\\s*(\\\\n|\\s)*(\\([^)]*\\))?(\\\\n|\\s)*\\{(\\\\n|\\s)*\\}",
  },
  {
    id: "test-after-edit",
    enabled: false,
    event: "post",
    toolMatch: "write_file|edit_file|multi_edit",
    run: "npm test",
  },
];

/** Hooks saved before the tool rename keep working: `run_command` is now `bash`. */
export function migrateHooks(hooks: Hook[]): Hook[] {
  return hooks.map((h) => ({
    ...h,
    toolMatch: h.toolMatch.replace(/\brun_command\b/g, "bash").replace(/^(write_file\|edit_file)$/, "$1|multi_edit"),
  }));
}

function safeRegex(src: string): RegExp | null {
  try {
    return new RegExp(src, "i");
  } catch {
    return null;
  }
}

/** First enabled pre-hook that blocks this call, or null. */
export function matchPreHook(hooks: Hook[] | undefined, tool: string, argsJson: string): Hook | null {
  for (const h of hooks ?? []) {
    if (!h.enabled || h.event !== "pre" || !h.pattern) continue;
    if (!safeRegex(`^(${h.toolMatch})$`)?.test(tool)) continue;
    if (safeRegex(h.pattern)?.test(argsJson)) return h;
  }
  return null;
}

/** Every enabled post-hook whose tool pattern covers this tool. */
export function matchPostHooks(hooks: Hook[] | undefined, tool: string): Hook[] {
  return (hooks ?? []).filter((h) => {
    if (!h.enabled || h.event !== "post" || !h.run?.trim()) return false;
    return safeRegex(`^(${h.toolMatch})$`)?.test(tool) ?? false;
  });
}

/** One line for the hooks list. */
export function describeHook(h: Hook): string {
  return h.event === "pre"
    ? `block ${h.toolMatch} when args match /${h.pattern ?? ""}/`
    : `after ${h.toolMatch} → run "${h.run ?? ""}"`;
}
