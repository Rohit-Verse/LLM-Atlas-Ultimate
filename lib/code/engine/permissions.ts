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

/** Git subcommands that change nothing. */
const GIT_READ = new Set(["status", "diff", "log", "show", "branch", "rev-parse", "ls-files", "blame", "remote", "tag"]);

function argsOf(raw?: string): Record<string, unknown> {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function gitSub(raw?: string): string {
  const a = argsOf(raw).args;
  return Array.isArray(a) && typeof a[0] === "string" ? a[0] : "";
}

/**
 * A rule for a family of commands: `bash(npm test:*)` covers `npm test` and
 * anything after it; `bash(git status)` covers exactly that. Rules live in
 * the same policy map as per-tool overrides.
 */
export function bashRuleMatches(rule: string, command: string): boolean {
  const m = /^bash\((.+)\)$/.exec(rule);
  if (!m) return false;
  const body = m[1].trim();
  const cmd = command.trim().replace(/\s+/g, " ");
  if (body.endsWith(":*")) {
    const prefix = body.slice(0, -2).trim();
    return cmd === prefix || cmd.startsWith(`${prefix} `);
  }
  return cmd === body;
}

/** Tools whose first word does not say enough: the rule keeps the second too. */
const TWO_WORD = new Set(["npm", "npx", "pnpm", "yarn", "bun", "node", "python", "python3", "pip", "cargo", "go", "git", "make", "dotnet", "deno"]);

/** The rule an "always allow" on this command adds: its command, any arguments. */
export function commandRule(command: string): string {
  const words = command.trim().split(/\s+/).filter(Boolean);
  const head = TWO_WORD.has(words[0]) && words[1] && !words[1].startsWith("-") ? words.slice(0, 2) : words.slice(0, 1);
  return `bash(${head.join(" ")}:*)`;
}

/** The most specific command rule that matches, if any. */
function bashRule(policy: ToolPolicy, rawArgs?: string): PolicyDecision | undefined {
  const command = String(argsOf(rawArgs).command ?? "");
  if (!command) return undefined;
  let best: { len: number; d: PolicyDecision } | undefined;
  for (const [rule, d] of Object.entries(policy)) {
    if (!rule.startsWith("bash(") || !bashRuleMatches(rule, command)) continue;
    // A deny always wins; otherwise the longer (more specific) rule.
    if (d === "deny") return "deny";
    if (!best || rule.length > best.len) best = { len: rule.length, d };
  }
  return best?.d;
}

/**
 * The decision for one call. `"plan"` is a refusal with its own message: the
 * call is not forbidden, only early.
 */
export function decide(
  mode: PermissionMode,
  name: string,
  policy: ToolPolicy = {},
  opts: { taskReadOnly?: boolean; args?: string } = {},
): Verdict {
  const sub = name === "git" ? gitSub(opts.args) : "";
  const kind = name === "git" ? (GIT_READ.has(sub) ? "read" : "exec") : callKind(name, opts);
  const override = (name === "bash" ? bashRule(policy, opts.args) : undefined) ?? policy[name];
  if (override === "deny") return "deny";
  if (mode === "plan" && kind !== "read") return "plan";
  // Publishing is never automatic: a push always asks, in every mode.
  if (name === "git" && sub === "push") return "ask";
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
