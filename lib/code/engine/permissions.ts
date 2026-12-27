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

import { needsAGlance, onlyLooks, publishes, splitCommands } from "../tools/commands";

export type PermissionMode = "ask" | "acceptEdits" | "plan" | "auto";

/** `onComputer` is the hint for a folder on the user's own computer, where a command is not undone by a checkpoint. */
export const PERMISSION_MODES: { id: PermissionMode; label: string; hint: string; onComputer?: string }[] = [
  { id: "ask", label: "Ask first", hint: "Asks before every edit and command" },
  {
    id: "acceptEdits",
    label: "Accept edits",
    hint: "Edits files and runs commands in its sandbox. Asks before risky ones",
    onComputer: "Edits files freely. Asks before running commands",
  },
  { id: "plan", label: "Plan", hint: "Looks around and proposes a plan. Changes nothing until you approve" },
  { id: "auto", label: "Auto", hint: "Never asks", onComputer: "Runs everything, but still asks before risky commands" },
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
  "kill_shell",
  "todo_write",
  "ask_user",
  "exit_plan_mode",
  "web_search",
  "web_fetch",
  "skill",
  // Borrowed from Chat. The memory is Atlas's own, and the person can see and change it.
  "search_documents",
  "read_document",
  "memory",
  "github",
  "atlas_graph",
  "atlas_catalog",
  "atlas_cost",
  "atlas_news",
  // A page of its own, apart from the one the person has open.
  "browser_open",
  "browser_look",
  "browser_act",
  "browser_eval",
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

/** The rules an "always allow" adds for a line of several commands: one for each that does something. */
export function commandRules(command: string): string[] {
  const parts = splitCommands(command).filter((p) => !onlyLooks(p));
  return [...new Set((parts.length ? parts : [command]).map(commandRule))];
}

/** Text the shell acts on that the words of a command do not show: substitution, redirection, variables. */
const HIDES_MORE = /\$\(|`|[<>]|\$\{?\w/;

/** What the command rules say about one simple command. The most specific rule wins. */
function ruleFor(rules: [string, PolicyDecision][], command: string): PolicyDecision | undefined {
  let best: { len: number; d: PolicyDecision } | undefined;
  for (const [rule, d] of rules) {
    if (bashRuleMatches(rule, command) && (!best || rule.length > best.len)) best = { len: rule.length, d };
  }
  return best?.d;
}

/**
 * What the command rules say about a line. A deny on any part denies it. An
 * allow has to cover every part: "always allow npm test" must not let
 * `npm test && rm -rf src` through.
 */
function bashRule(policy: ToolPolicy, rawArgs?: string): PolicyDecision | undefined {
  const command = String(argsOf(rawArgs).command ?? "").trim();
  if (!command) return undefined;
  const rules = Object.entries(policy).filter(([rule]) => rule.startsWith("bash("));
  if (!rules.length) return undefined;
  const parts = splitCommands(command);
  if (rules.some(([rule, d]) => d === "deny" && [command, ...parts].some((p) => bashRuleMatches(rule, p)))) return "deny";
  // Allowed word for word: whatever is in it, this is the line that was approved.
  if (policy[`bash(${command.replace(/\s+/g, " ")})`] === "allow") return "allow";
  const said = parts.filter((p) => !onlyLooks(p)).map((p) => ruleFor(rules, p));
  if (said.includes("ask")) return "ask";
  if (!said.length || said.includes(undefined)) return undefined;
  return HIDES_MORE.test(command.replace(/2>&1|[12]?>\s*\/dev\/null/g, "")) ? undefined : "allow";
}

/** Files that change what runs later, or how: worth a look before they are written on a real computer. */
const PROTECTED = /(^|\/)\.(git|husky|vscode|idea|ssh|aws)\/|(^|\/)\.(npmrc|yarnrc(\.yml)?|gitconfig|gitmodules|bashrc|zshrc|profile|bash_profile|envrc)$|(^|\/)\.github\/workflows\/|(^|\/)\.env(\.|$)/i;

export function isProtectedPath(path: string): boolean {
  return PROTECTED.test(path.replace(/\\/g, "/"));
}

/** Files that hold keys and passwords. What is read of them goes to the model, so on a real computer that is asked for too. */
const SECRET = /(^|\/)\.env(\.(?!example$|sample$|template$|dist$)[\w-]+)*$|(^|\/)\.(ssh|aws|gnupg)(\/|$)|(^|\/)\.(npmrc|netrc|pypirc)$|\.(pem|key|p12|pfx|keystore)$|(^|\/)id_(rsa|ed25519|ecdsa)$/i;

export function isSecretPath(path: string): boolean {
  return SECRET.test(path.replace(/\\/g, "/"));
}

/** One that stands for several files, that of keys among them: `.e*`. */
const SECRET_GLOB = /(^|[\\/])\.(e(nv?)?)?[*?[]/;
/** The words of a line that could name a file, wherever in it they stand. */
const pathsIn = (command: string) => command.split(/[\s"'`()<>|&;=,@]+/).filter(Boolean);

/**
 * What always needs a yes, whatever the mode is and whatever was allowed
 * before: putting something where others see it, and on the person's own
 * computer touching the files that hold keys or decide what runs.
 */
export function alwaysAsks(name: string, rawArgs: string | undefined, local: boolean): boolean {
  if (name === "chrome") return true;
  if (name === "git") return gitSub(rawArgs) === "push";
  const a = argsOf(rawArgs);
  if (name === "bash") {
    const command = String(a.command ?? "");
    if (publishes(command)) return true;
    return local && pathsIn(command).some((w) => isSecretPath(w) || SECRET_GLOB.test(w) || (isProtectedPath(w) && !onlyLooks(command)));
  }
  if (!local) return false;
  const path = String(a.path ?? "");
  if (EDIT.has(name)) return isProtectedPath(path) || isSecretPath(path);
  return (name === "read_file" || name === "grep") && [path, String(a.glob ?? "")].some(isSecretPath);
}

/**
 * The decision for one call. `"plan"` is a refusal with its own message: the
 * call is not forbidden, only early.
 */
export function decide(
  mode: PermissionMode,
  name: string,
  policy: ToolPolicy = {},
  /** `local`: the project is a folder on the user's own computer, where nothing is undone by a checkpoint. */
  opts: { taskReadOnly?: boolean; args?: string; local?: boolean } = {},
): Verdict {
  const sub = name === "git" ? gitSub(opts.args) : "";
  // A command that only looks (`ls`, `cat`, `npm ls`) is a read like any other.
  const looks = name === "bash" && onlyLooks(String(argsOf(opts.args).command ?? ""), !opts.local);
  const kind = name === "git" ? (GIT_READ.has(sub) ? "read" : "exec") : looks ? "read" : callKind(name, opts);
  const override = (name === "bash" ? bashRule(policy, opts.args) : undefined) ?? policy[name];
  if (override === "deny") return "deny";
  if (mode === "plan" && kind !== "read") return "plan";
  if (alwaysAsks(name, opts.args, !!opts.local)) return "ask";
  if (override) return override;
  if (opts.local && mode === "auto" && name === "bash" && needsAGlance(String(argsOf(opts.args).command ?? ""))) return "ask";
  if (kind === "read" || mode === "auto") return "allow";
  if (mode === "acceptEdits") {
    if (kind === "edit") return "allow";
    // The browser's own sandbox: a command there can reach the project and
    // nothing else, and every turn starts from a checkpoint. Asking about each
    // one only leaves work standing still while nobody is looking.
    if (!opts.local && (name === "run_python" || name === "task")) return "allow";
    if (!opts.local && name === "bash" && !needsAGlance(String(argsOf(opts.args).command ?? ""), true)) return "allow";
  }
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
    // Off unless asked for: it rejects the whole file, and ignoring a failure
    // on purpose (a blocked localStorage) is ordinary code.
    id: "guard-empty-catch",
    enabled: false,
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

/** The empty-catch guard used to be on for everyone. Someone who changed it keeps it. */
export function relaxEmptyCatch(hooks: Hook[]): Hook[] {
  const now = DEFAULT_HOOKS.find((h) => h.id === "guard-empty-catch");
  return hooks.map((h) => (h.id === "guard-empty-catch" && h.pattern === now?.pattern ? { ...h, enabled: false } : h));
}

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
