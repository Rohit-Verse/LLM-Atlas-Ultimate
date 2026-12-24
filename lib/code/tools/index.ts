/**
 * The coding tools: files, search and the shell, run against a workspace.
 *
 * Shaped after Claude Code's, because models are trained on that shape:
 * `read_file` returns numbered lines and takes a range, `edit_file` is an exact
 * string replacement that must match once, `multi_edit` applies several to one
 * file atomically, `glob` and `grep` search without reading everything, and
 * `bash` can leave a command running in the background.
 *
 * Every mutation returns a `ChangeRecord`, so the UI can show a diff, revert it
 * and build a change set from it.
 *
 * The tools that need the turn rather than the workspace (sub-agents, the
 * checklist, questions, plan approval, the web, skills, connectors) are run by
 * the engine; this module never sees them.
 *
 * No React. Tested against the in-memory workspace.
 */

import type { ToolDef } from "@/lib/router";
import { applyEditTo } from "@/lib/agent-core/edit-match";
import { diffLines, diffStat } from "@/lib/diff";
import { describeSecretBlock, scanSecrets, shouldScanPath } from "@/lib/engine/security";
import { dirname, isTextPath, normalizeProjectPath, type FileContent } from "../project/files";
import type { FileDelta, Workspace } from "../workspace";
import { clipOutput, failureHint, parsePackage, pythonIn, forSandbox,
  refuseCommand, staysUp, type CommandContext } from "./commands";
import { globToRegExp } from "./glob";
import type { SeenFiles } from "./seen";
import type { ShellManager } from "./shells";
import { describeBreakage } from "./syntax";

export { SeenFiles } from "./seen";

export interface ChangeRecord {
  id: string;
  path: string;
  /** null: the file did not exist before. Binary files are recorded as null too. */
  before: string | null;
  /** null: the file was deleted. */
  after: string | null;
  tool: "write_file" | "edit_file" | "multi_edit" | "delete_file" | "bash" | "run_python" | "editor" | "restore";
  ts: number;
}

export interface ToolExecution {
  /** Returned to the model as the tool message. */
  result: string;
  isError?: boolean;
  /** File mutations, when any happened. */
  changes?: ChangeRecord[];
  /** Short label for the UI chip. */
  display?: string;
  /** Something changed that `changes` cannot show (a folder on the user's computer). */
  touched?: boolean;
}

export interface CodeToolContext {
  ws: Workspace;
  shells: ShellManager;
  onTerminal?: (text: string) => void;
  /** Files the agent has read or written this session. */
  seen: SeenFiles;
  /**
   * Directories whose `ATLAS.md` has been shown to the agent. The root one is
   * in the system prompt; a nested one is attached to the first read inside
   * its directory.
   */
  memoryShown: Set<string>;
  runPython?: (code: string) => Promise<{
    output: string;
    error?: string;
    note?: string;
    written: { path: string; before: FileContent | null; after: FileContent }[];
  }>;
  /** Default foreground timeout. */
  timeoutMs?: number;
  uid?: () => string;
}

const MAX_RESULT = 30_000;
const DEFAULT_READ_LINES = 2_000;
const MAX_LINE = 2_000;
/** Room for a command's output. A failure gets less: its cause is at one end or the other. */
const MAX_EXEC_OUTPUT = 14_000;
const MAX_EXEC_FAILURE = 10_000;
/** Files a single command may add to the change list. */
const MAX_COMMAND_CHANGES = 200;
const MAX_WAIT_MS = 120_000;

/** Commands run with nobody at the keyboard: no prompts, no watch modes, no browser windows. */
const AGENT_ENV: Record<string, string> = {
  CI: "true",
  NO_COLOR: "1",
  BROWSER: "none",
  npm_config_yes: "true",
  npm_config_fund: "false",
  npm_config_audit: "false",
  npm_config_update_notifier: "false",
  NEXT_TELEMETRY_DISABLED: "1",
  ASTRO_TELEMETRY_DISABLED: "1",
};
const MAX_GLOB = 200;
const MAX_LIST = 500;
const DEFAULT_TIMEOUT = 120_000;
const MAX_TIMEOUT = 600_000;

const fn = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDef => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

export const CODE_TOOL_DEFS: ToolDef[] = [
  fn(
    "list_files",
    "List the project's files with sizes (node_modules, .git and build output are left out). Use it once to orient yourself; use glob to find files by pattern.",
    { path: { type: "string", description: "Only list under this directory." } },
  ),
  fn(
    "read_file",
    "Read a text file. Returns numbered lines (cat -n style). Reads up to 2000 lines from `offset`; pass offset and limit to read part of a long file. Lines over 2000 characters are cut. Read a file before editing it.",
    {
      path: { type: "string", description: "Project-relative path, e.g. src/app.ts" },
      offset: { type: "number", description: "1-based line to start from." },
      limit: { type: "number", description: "How many lines to read." },
    },
    ["path"],
  ),
  fn(
    "write_file",
    "Create a file or replace one entirely. To change part of an existing file use edit_file or multi_edit. An existing file must be read first.",
    { path: { type: "string" }, content: { type: "string", description: "The whole new file." } },
    ["path", "content"],
  ),
  fn(
    "edit_file",
    "Replace an exact string in a file. Copy old_string from the file as it is, including indentation and without read_file's line numbers. It must match one place: add surrounding lines to make it unique, or set replace_all to change every occurrence. The result shows the changed lines.",
    {
      path: { type: "string" },
      old_string: { type: "string" },
      new_string: { type: "string" },
      replace_all: { type: "boolean", description: "Replace every occurrence. Default false." },
    },
    ["path", "old_string", "new_string"],
  ),
  fn(
    "multi_edit",
    "Several exact-string replacements in one file, applied in order and atomically: if any edit fails to match, none is applied. Each edit sees the result of the ones before it. Prefer this over several edit_file calls on one file.",
    {
      path: { type: "string" },
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: {
            old_string: { type: "string" },
            new_string: { type: "string" },
            replace_all: { type: "boolean" },
          },
          required: ["old_string", "new_string"],
        },
      },
    },
    ["path", "edits"],
  ),
  fn("delete_file", "Delete a file.", { path: { type: "string" } }, ["path"]),
  fn(
    "glob",
    "Find files by name pattern, e.g. **/*.ts, src/**/*.{js,jsx}, *.test.js. A pattern without a slash matches at any depth. Returns matching paths.",
    {
      pattern: { type: "string" },
      path: { type: "string", description: "Only search under this directory." },
    },
    ["pattern"],
  ),
  fn(
    "grep",
    "Search file contents with a regular expression (JavaScript syntax). Defaults to listing the files that match; use output_mode \"content\" for matching lines with line numbers, or \"count\" for counts per file. Narrow with glob (e.g. *.ts) or path.",
    {
      pattern: { type: "string" },
      path: { type: "string", description: "A file or directory to search in." },
      glob: { type: "string", description: "Only files matching this glob." },
      output_mode: { type: "string", enum: ["files_with_matches", "content", "count"] },
      case_insensitive: { type: "boolean" },
      context: { type: "number", description: "Lines of context around each match (content mode)." },
      multiline: { type: "boolean", description: "Let . and the pattern span lines." },
      head_limit: { type: "number", description: "Return at most this many lines or files." },
    },
    ["pattern"],
  ),
  fn(
    "bash",
    "Run a shell command in the project. Returns its output and exit code. Each call starts in the project root unless cwd is set. Nobody can answer a prompt, so pass flags that do (--yes, --template). Start servers and watchers with run_in_background; a command still running at its timeout is moved to the background, not stopped. Use the file tools, not cat, sed or echo, to read and change files.",
    {
      command: { type: "string" },
      description: { type: "string", description: "Five to ten words on what this does." },
      cwd: { type: "string", description: "Project-relative directory to run in." },
      timeout_ms: { type: "number", description: "How long to wait before moving it to the background, up to 600000. Default 120000." },
      run_in_background: { type: "boolean" },
    },
    ["command"],
  ),
  fn(
    "bash_output",
    "Read what a background command has printed since you last checked, and whether it is still running. With filter, searches everything it has printed. Use wait_seconds instead of checking again and again.",
    {
      shell_id: { type: "string" },
      filter: { type: "string", description: "Only lines matching this regular expression." },
      wait_seconds: { type: "number", description: "Wait up to this long (max 120) for it to finish, or for a line matching filter." },
    },
    ["shell_id"],
  ),
  fn("kill_shell", "Stop a background command.", { shell_id: { type: "string" } }, ["shell_id"]),
  fn(
    "run_python",
    "Run Python 3 (Pyodide, in the browser). The project's files are in the working directory, so open('data.csv') works, and files Python creates or changes are saved back to the project. Globals persist between calls. What a script imports is installed by itself: pandas, matplotlib, scikit-learn, openpyxl, docx, reportlab and most of PyPI. No network.",
    { code: { type: "string" } },
    ["code"],
  ),
];

/** Only on a real machine (the local runner): git, run without a shell, from a fixed list. */
export const GIT_TOOL_DEF = fn(
  "git",
  "Run git in the project. Pass the arguments as a list, e.g. [\"status\"], [\"diff\", \"--stat\"], [\"log\", \"--oneline\", \"-10\"], [\"add\", \"src/a.ts\"], [\"commit\", \"-m\", \"Fix the parser\"]. Allowed: status, diff, log, show, branch, rev-parse, ls-files, blame, remote -v, tag -l, add, commit, restore, checkout, switch, stash, reset, rm, mv, merge, fetch, pull, push. push always asks the user. Commit only when the user asked for it.",
  { args: { type: "array", items: { type: "string" } } },
  ["args"],
);

export const CODE_TOOL_NAMES = [...CODE_TOOL_DEFS.map((d) => d.function.name), "git"];

/** Tools that change nothing, and so may run alongside each other. */
export const CODE_READ_TOOLS = new Set(["list_files", "read_file", "glob", "grep", "bash_output"]);

const defaultUid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function statLine(before: string | null, after: string | null): string {
  const { added, removed } = diffStat(diffLines(before ?? "", after ?? ""));
  return `+${added} -${removed}`;
}

function cap(s: string, n = MAX_RESULT): string {
  return s.length > n ? `${s.slice(0, n)}\n… (cut at ${n} characters)` : s;
}

function under(dir: string | undefined, path: string): boolean {
  if (!dir) return true;
  const d = normalizeProjectPath(dir);
  return path === d || path.startsWith(`${d}/`);
}

/** cat -n style. Stops early at `budget` characters, always at the end of a line. */
export function numberLines(text: string, offset = 1, limit = DEFAULT_READ_LINES, budget = Infinity): {
  body: string;
  shown: number;
  total: number;
} {
  const lines = text.split("\n");
  // A trailing newline is not a line of its own.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const start = Math.max(1, Math.floor(offset));
  const slice = lines.slice(start - 1, start - 1 + Math.max(1, Math.floor(limit)));
  const width = String(start + slice.length - 1).length;
  const rows: string[] = [];
  let used = 0;
  for (const [i, l] of slice.entries()) {
    const n = String(start + i).padStart(Math.max(width, 4), " ");
    const row = `${n}\t${l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)}… (line cut)` : l}`;
    if (rows.length && used + row.length > budget) break;
    rows.push(row);
    used += row.length + 1;
  }
  return { body: rows.join("\n"), shown: rows.length, total: lines.length };
}

/** The lines an edit changed, numbered, with a little around them. */
function changedLines(before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let end = 0;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const from = Math.max(1, top - 1);
  const to = Math.min(b.length, b.length - end + 2);
  const { body, shown } = numberLines(after, from, Math.min(to - from + 1, 24));
  return shown < to - from + 1 ? `${body}\n… and ${to - from + 1 - shown} more lines` : body;
}

/** Paths the agent may have meant: same name elsewhere, or a different case. */
function similarPaths(wanted: string, paths: string[]): string[] {
  const name = wanted.split("/").pop()!.toLowerCase();
  const stem = name.replace(/\.[^.]+$/, "");
  const exact = paths.filter((p) => p.toLowerCase() === wanted.toLowerCase());
  const sameName = paths.filter((p) => p.split("/").pop()!.toLowerCase() === name);
  const sameStem = paths.filter((p) => p.split("/").pop()!.toLowerCase().replace(/\.[^.]+$/, "") === stem);
  return [...new Set([...exact, ...sameName, ...sameStem])].slice(0, 4);
}

/** Why a file cannot be opened, with the file that was probably meant. */
async function missing(ctx: CodeToolContext, path: string): Promise<ToolExecution> {
  const paths = (await ctx.ws.listFiles()).map((f) => f.path);
  const inside = paths.filter((p) => p.startsWith(`${path}/`));
  if (inside.length) {
    return {
      result: `${path} is a folder. It contains:\n${inside.slice(0, 60).join("\n")}${inside.length > 60 ? `\n… and ${inside.length - 60} more` : ""}`,
      isError: true,
      display: "a folder",
    };
  }
  const near = similarPaths(path, paths);
  return {
    result: `${path} does not exist.${near.length ? ` Did you mean ${near.join(" or ")}?` : " Use glob or list_files to see what does."}`,
    isError: true,
    display: "not found",
  };
}

function secretBlock(path: string, before: string | null, after: string): ToolExecution | null {
  if (!shouldScanPath(path)) return null;
  const prior = before ? scanSecrets(before) : [];
  const introduced = scanSecrets(after).filter((f) => !prior.some((b) => b.kind === f.kind));
  if (!introduced.length) return null;
  return { result: describeSecretBlock(path, introduced), isError: true, display: "blocked: secret" };
}

/** The nested ATLAS.md files a read in this directory should bring along. */
async function nestedMemory(ctx: CodeToolContext, path: string): Promise<string> {
  const notes: string[] = [];
  let dir = dirname(path);
  const chain: string[] = [];
  while (dir) {
    chain.unshift(dir);
    dir = dirname(dir);
  }
  for (const d of chain) {
    if (ctx.memoryShown.has(d)) continue;
    ctx.memoryShown.add(d);
    const file = `${d}/ATLAS.md`;
    const text = await ctx.ws.readFile(file).catch(() => null);
    if (text?.trim()) notes.push(`<project_notes path="${file}">\n${text.trim().slice(0, 4_000)}\n</project_notes>`);
  }
  return notes.length ? `\n\n${notes.join("\n")}` : "";
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

/** Run one coding tool. Never throws, except to propagate an abort. */
export async function runCodeTool(name: string, argsJson: string, ctx: CodeToolContext): Promise<ToolExecution> {
  const uid = ctx.uid ?? defaultUid;
  let args: Record<string, unknown>;
  try {
    const parsed = argsJson.trim() ? JSON.parse(argsJson) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    args = parsed as Record<string, unknown>;
  } catch {
    return { result: `Arguments for ${name} were not a JSON object: ${argsJson.slice(0, 200)}`, isError: true };
  }

  const record: RecordChange = (path, before, after, tool) => ({
    id: uid(),
    path,
    before,
    after,
    tool,
    ts: Date.now(),
  });

  try {
    switch (name) {
      case "list_files": {
        const files = (await ctx.ws.listFiles()).filter((f) => under(args.path as string | undefined, f.path));
        if (!files.length) return { result: args.path ? `Nothing under ${str(args.path)}.` : "(the project is empty)" };
        const shown = files.slice(0, MAX_LIST).map((f) => `${f.path} (${fmtBytes(f.size)})`);
        const more = files.length > MAX_LIST ? `\n… and ${files.length - MAX_LIST} more; use glob to narrow.` : "";
        return { result: shown.join("\n") + more, display: `${files.length} files` };
      }

      case "read_file": {
        const path = normalizeProjectPath(args.path);
        if (!(await ctx.ws.exists(path))) return await missing(ctx, path);
        if (!isTextPath(path)) return { result: `${path} is a binary file and cannot be read as text.`, isError: true };
        const content = await ctx.ws.readFile(path);
        ctx.seen.add(path, content);
        const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
        const limit = Number(args.limit) || DEFAULT_READ_LINES;
        const { body, shown, total } = numberLines(content, offset, limit, MAX_RESULT);
        if (total === 0 || (total === 1 && content === "")) {
          return { result: `${path} is empty.`, display: `${path} (empty)` };
        }
        if (shown === 0) return { result: `${path} has ${total} lines, so there is nothing at line ${offset}.`, isError: true };
        const end = offset + shown - 1;
        const partial = offset > 1 || end < total;
        const note = partial ? `\n\n(lines ${offset}-${end} of ${total}; pass offset to read more)` : "";
        const memory = await nestedMemory(ctx, path);
        return {
          result: body + note + memory,
          display: partial ? `${path} L${offset}-${end}` : `${path} (${total} lines)`,
        };
      }

      case "write_file": {
        const path = normalizeProjectPath(args.path);
        const content = str(args.content);
        const exists = await ctx.ws.exists(path);
        const before = exists ? await ctx.ws.readFile(path).catch(() => null) : null;
        const unread = exists && !ctx.seen.has(path);
        const stale = before !== null && ctx.seen.changedSince(path, before);
        if (before !== null && (unread || stale)) {
          // Shown here rather than asked for: the next call can then be right.
          ctx.seen.add(path, before);
          const { body, shown, total } = numberLines(before, 1, DEFAULT_READ_LINES, 16_000);
          return {
            result:
              `Not written. ${path} ${unread ? "already exists and you had not read it" : "has changed since you read it (the user or a command edited it)"}. ` +
              `This is what it says now${shown < total ? ` (first ${shown} of ${total} lines)` : ""}. Change it with edit_file, or call write_file again if it should be replaced.\n\n${body}`,
            isError: true,
            display: unread ? "read first" : "changed since",
          };
        }
        if (before === content) return { result: `${path} already says exactly this; nothing to write.`, display: "no change" };
        const blocked = secretBlock(path, before, content);
        if (blocked) return blocked;
        await ctx.ws.writeFile(path, content);
        ctx.seen.add(path, content);
        return {
          result:
            `${exists ? "Replaced" : "Created"} ${path} (${content.split("\n").length} lines, ${statLine(before, content)})` +
            (await describeBreakage(path, before, content)),
          display: `${path} ${statLine(before, content)}`,
          changes: [record(path, before, content, "write_file")],
        };
      }

      case "edit_file":
      case "multi_edit": {
        const path = normalizeProjectPath(args.path);
        if (!(await ctx.ws.exists(path))) {
          const none = await missing(ctx, path);
          return { ...none, result: `${none.result} To create it, use write_file.` };
        }
        const before = await ctx.ws.readFile(path);
        const edits =
          name === "edit_file"
            ? [{ old_string: str(args.old_string), new_string: str(args.new_string), replace_all: !!args.replace_all }]
            : Array.isArray(args.edits)
              ? (args.edits as Record<string, unknown>[]).map((e) => ({
                  old_string: str(e?.old_string),
                  new_string: str(e?.new_string),
                  replace_all: !!e?.replace_all,
                }))
              : [];
        if (!edits.length) return { result: "edits must be a non-empty array.", isError: true };
        // Quoting a good stretch of the file word for word shows it was read,
        // if not with read_file. A guess does not.
        const quoted = edits.every((e) => e.old_string.trim().length >= 12 && before.includes(e.old_string));
        if (!ctx.seen.has(path) && !quoted) {
          return { result: `Read ${path} before editing it.`, isError: true, display: "read first" };
        }
        let after = before;
        let replaced = 0;
        const loosely = new Set<string>();
        for (let i = 0; i < edits.length; i++) {
          const r = applyEditTo(after, edits[i], path);
          if (!r.ok) {
            const which = edits.length > 1 ? `Edit ${i + 1} of ${edits.length}: ` : "";
            return { result: `${which}${r.error}${edits.length > 1 ? " No edits were applied." : ""}`, isError: true };
          }
          after = r.content;
          replaced += r.count;
          if (r.how !== "exact") loosely.add(r.how);
        }
        const blocked = secretBlock(path, before, after);
        if (blocked) return blocked;
        await ctx.ws.writeFile(path, after);
        ctx.seen.add(path, after);
        const loose = loosely.size ? ` old_string did not match exactly; it was matched ignoring ${[...loosely].join(" and ")}.` : "";
        return {
          result:
            `Edited ${path}: ${replaced} replacement${replaced === 1 ? "" : "s"} (${statLine(before, after)}).${loose}\n${changedLines(before, after)}` +
            (await describeBreakage(path, before, after)),
          display: `${path} ${statLine(before, after)}`,
          changes: [record(path, before, after, name)],
        };
      }

      case "delete_file": {
        const path = normalizeProjectPath(args.path);
        if (!(await ctx.ws.exists(path))) return await missing(ctx, path);
        const before = isTextPath(path) ? await ctx.ws.readFile(path).catch(() => null) : null;
        await ctx.ws.deleteFile(path);
        ctx.seen.delete(path);
        return { result: `Deleted ${path}.`, display: path, changes: [record(path, before, null, "delete_file")] };
      }

      case "glob": {
        const pattern = str(args.pattern).trim();
        if (!pattern) return { result: "pattern is required.", isError: true };
        const re = globToRegExp(pattern);
        const hits = (await ctx.ws.listFiles())
          .map((f) => f.path)
          .filter((p) => under(args.path as string | undefined, p))
          .filter((p) => {
            const rel = args.path ? p.slice(normalizeProjectPath(args.path).length + 1) : p;
            return re.test(rel) || re.test(p);
          });
        if (!hits.length) return { result: `No files match ${pattern}.`, display: "0 files" };
        const more = hits.length > MAX_GLOB ? `\n… and ${hits.length - MAX_GLOB} more; narrow the pattern.` : "";
        return { result: hits.slice(0, MAX_GLOB).join("\n") + more, display: `${hits.length} files` };
      }

      case "grep":
        return await grep(args, ctx);

      case "git": {
        const git = (ctx.ws as Workspace & { git?: (a: string[]) => Promise<{ code: number; stdout: string; stderr: string }> }).git;
        if (!git) return { result: "git is only available when Atlas works on a folder on your computer.", isError: true };
        const list = Array.isArray(args.args) ? args.args.map(String) : [];
        if (!list.length) return { result: "args must be a non-empty list, e.g. [\"status\"].", isError: true };
        ctx.onTerminal?.(`$ git ${list.join(" ")}\n`);
        const res = await git(list);
        const out = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n");
        if (out) ctx.onTerminal?.(`${out}\n`);
        return {
          result: `${cap(out || "(no output)")}\n\n[exit code ${res.code}]`,
          isError: res.code !== 0,
          display: `git ${list.slice(0, 3).join(" ")} → exit ${res.code}`,
        };
      }

      case "bash":
        return await bash(args, ctx, record);

      case "bash_output":
        return await bashOutput(args, ctx);

      case "kill_shell": {
        const info = ctx.shells.kill(str(args.shell_id));
        if (!info) return { result: `No background shell ${str(args.shell_id)}.`, isError: true };
        return { result: `${info.id} is stopped.`, display: `${info.id} stopped` };
      }

      case "run_python": {
        const code = str(args.code);
        if (!code.trim()) return { result: "code is required.", isError: true };
        return await python(code, ctx, record);
      }

      default:
        return { result: `Unknown tool: ${name}`, isError: true };
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return { result: `Error: ${(e as Error).message}`, isError: true };
  }
}

type RecordChange = (path: string, before: string | null, after: string | null, tool: ChangeRecord["tool"]) => ChangeRecord;

/** The change records for what a command did to the files, and whether it did anything at all. */
function commandChanges(changed: FileDelta[] | undefined, record: RecordChange): Pick<ToolExecution, "changes" | "touched"> & { line: string } {
  if (!changed?.length) return { line: "" };
  const changes = changed
    .filter((d) => (typeof d.before === "string" || d.before === null) && (typeof d.after === "string" || d.after === null))
    .slice(0, MAX_COMMAND_CHANGES)
    .map((d) => record(d.path, d.before as string | null, d.after as string | null, "bash"));
  const named = changed.slice(0, 12).map((d) => `${d.path}${d.before === null ? " (new)" : d.after === null ? " (deleted)" : ""}`);
  return {
    changes: changes.length ? changes : undefined,
    touched: true,
    line: `\n[files changed: ${named.join(", ")}${changed.length > named.length ? ` and ${changed.length - named.length} more` : ""}]`,
  };
}

/** The folder a command works in: its cwd, and any `cd` it starts with. */
function commandDir(command: string, cwd: string | undefined): string {
  const into = /^\s*cd\s+(["']?)([\w./@-]+)\1\s*(&&|;)/.exec(command)?.[2];
  const parts = [...(cwd ?? "").split("/"), ...(into ?? "").split("/")].filter((p) => p && p !== ".");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.length ? `${out.join("/")}/` : "";
}

async function isInstalled(ws: Workspace, dir: string): Promise<boolean> {
  for (const marker of [".package-lock.json", ".modules.yaml", ".yarn-integrity"]) {
    if (await ws.exists(`${dir}node_modules/${marker}`)) return true;
  }
  return false;
}

async function python(code: string, ctx: CodeToolContext, record: RecordChange): Promise<ToolExecution> {
  if (!ctx.runPython) return { result: "Python is unavailable here.", isError: true };
  ctx.onTerminal?.(`>>> python (${code.split("\n").length} lines)\n`);
  const res = await ctx.runPython(code);
  if (res.output.trim()) ctx.onTerminal?.(res.output.trimEnd() + "\n");
  if (res.error) ctx.onTerminal?.(res.error + "\n");
  const changes = res.written.map((w) =>
    record(
      w.path,
      typeof w.before === "string" ? w.before : null,
      typeof w.after === "string" ? w.after : null,
      "run_python",
    ),
  );
  for (const w of res.written) ctx.seen.add(w.path, typeof w.after === "string" ? w.after : undefined);
  const files = res.written.length
    ? `\n\nFiles written: ${res.written.map((w) => w.path).join(", ")}`
    : "";
  const body = [res.note, res.output.trim(), res.error].filter(Boolean).join("\n");
  return {
    result: cap(body || "(no output; print what you want to see)") + files,
    isError: !!res.error,
    display: res.error ? "python error" : res.written.length ? `python · ${res.written.length} files` : "python ok",
    changes: changes.length ? changes : undefined,
  };
}

async function bash(args: Record<string, unknown>, ctx: CodeToolContext, record: RecordChange): Promise<ToolExecution> {
  const asked = str(args.command).trim();
  if (!asked) return { result: "command is required.", isError: true };
  const command = ctx.ws.kind === "webcontainer" ? forSandbox(asked) : asked;
  const rawCwd = str(args.cwd).trim();
  const cwd = rawCwd && !/^[./\\]+$/.test(rawCwd) ? normalizeProjectPath(rawCwd) : undefined;
  const dir = commandDir(command, cwd);
  const about: CommandContext = {
    kind: ctx.ws.kind,
    pkg: parsePackage(await ctx.ws.readFile(`${dir}package.json`).catch(() => null)),
  };
  // The browser has Python, only not as a program.
  const script = ctx.ws.kind !== "local" && ctx.runPython && !args.run_in_background ? pythonIn(command, dir.replace(/\/$/, "")) : null;
  if (script) return python(script, ctx, record);
  const refusal = refuseCommand(command, about);
  if (refusal) return { result: `Not run. ${refusal}`, isError: true, display: "cannot run here" };

  const label = command.replace(/\s+/g, " ").slice(0, 60);
  const run = { cwd, env: AGENT_ENV };

  // A dev server asked for in the foreground is a dev server all the same.
  if (args.run_in_background || staysUp(command, about.pkg)) {
    const already = ctx.shells.running(command);
    if (already) {
      return {
        result: `This is already running as ${already.id}${already.ports?.length ? ` on port ${already.ports.join(", ")}` : ""}. It picks up file changes by itself. To restart it, stop it with kill_shell first.`,
        display: `${already.id} already running`,
      };
    }
    const info = await ctx.shells.start(command, run);
    // Long enough to see it come up, or fall over.
    await ctx.shells.waitFor(info.id, 10_000, /localhost:\d+|127\.0\.0\.1:\d+|\bready\b|listening|compiled|\berror\b/i);
    const now = ctx.shells.read(info.id)!;
    const out = clipOutput(now.output, MAX_EXEC_FAILURE);
    if (now.info.status !== "running") {
      const hint = failureHint(now.output, about, await isInstalled(ctx.ws, dir));
      return {
        result: `${out || "(no output)"}\n\n[it ended at once, exit code ${now.info.exitCode ?? "unknown"}]${hint ? `\n${hint}` : ""}`,
        isError: now.info.exitCode !== 0,
        display: `${label} → exit ${now.info.exitCode ?? "?"}`,
      };
    }
    const port = now.info.ports?.[0];
    return {
      result:
        `Running in the background as ${info.id}${port ? `; its server is up on port ${port} and shows in the preview` : ""}. ` +
        `Read more of its output with bash_output, stop it with kill_shell.${out ? `\n\nSo far:\n${out}` : ""}`,
      display: `${label} → ${info.id}`,
    };
  }

  const timeoutMs = Math.min(MAX_TIMEOUT, Math.max(1_000, Number(args.timeout_ms) || ctx.timeoutMs || DEFAULT_TIMEOUT));
  const res = await ctx.shells.run(command, { ...run, timeoutMs });

  if (res.moved) {
    const why =
      res.moved === "server"
        ? `Its server is up on port ${res.info.ports?.join(", ")} and shows in the preview, so it was left running in the background as ${res.info.id}.`
        : res.moved === "user"
          ? `The user moved it to the background as ${res.info.id}. Carry on without waiting for it.`
          : `Still running after ${Math.round(timeoutMs / 1000)}s, so it was moved to the background as ${res.info.id}. It has not been stopped: check it with bash_output (wait_seconds waits for it to finish), or stop it with kill_shell.`;
    return { result: `${clipOutput(res.output, MAX_EXEC_FAILURE) || "(no output yet)"}\n\n[${why}]`, display: `${label} → ${res.info.id}` };
  }
  if (res.question) {
    return {
      result:
        `${clipOutput(res.output, MAX_EXEC_FAILURE)}\n\n[Stopped: it was waiting for an answer to "${res.question}", and nobody can type one here. ` +
        `Run it again with flags that answer it, for example --yes or --template react-ts, or write the files yourself.]`,
      isError: true,
      display: `${label} → asked a question`,
    };
  }
  if (res.interrupted) return { result: "Stopped by the user before it finished.", isError: true, display: `${label} → stopped` };

  const code = res.code ?? 1;
  const failed = code !== 0;
  const max = failed ? MAX_EXEC_FAILURE : MAX_EXEC_OUTPUT;
  const kept = res.output.length > max ? ctx.shells.keep(command, res.output, code) : null;
  const did = commandChanges(res.changed, record);
  const hint = failed ? failureHint(res.output, about, await isInstalled(ctx.ws, dir)) : null;
  return {
    result:
      `${clipOutput(res.output, max, kept ? `bash_output with shell_id "${kept.id}" and a filter searches all of it` : undefined) || "(no output)"}` +
      `\n\n[exit code ${code}]${did.line}${hint ? `\n${hint}` : ""}`,
    isError: failed,
    display: `${label} → exit ${code}`,
    changes: did.changes,
    touched: did.touched,
  };
}

async function bashOutput(args: Record<string, unknown>, ctx: CodeToolContext): Promise<ToolExecution> {
  const id = str(args.shell_id);
  let filter: RegExp | undefined;
  if (args.filter) {
    try {
      filter = new RegExp(str(args.filter), "i");
    } catch {
      return { result: "filter is not a valid regular expression.", isError: true };
    }
  }
  const wait = Math.min(MAX_WAIT_MS, Math.max(0, Number(args.wait_seconds) || 0) * 1_000);
  if (wait) await ctx.shells.waitFor(id, wait, filter);
  const r = ctx.shells.read(id, filter);
  if (!r) {
    const known = ctx.shells.list().map((s) => s.id).join(", ") || "none";
    return { result: `No background shell ${id || "with that id"}. Running or finished: ${known}.`, isError: true };
  }
  const state =
    r.info.status === "running" ? "still running" : r.info.status === "killed" ? "killed" : `exited with code ${r.info.exitCode}`;
  const none = filter ? "(no line matches)" : "(no new output)";
  return {
    result: `${r.skipped ? "(earlier output was dropped)\n" : ""}${clipOutput(r.output, MAX_EXEC_OUTPUT) || none}\n\n[${id} ${state}]`,
    display: `${id} · ${state}`,
  };
}

async function grep(args: Record<string, unknown>, ctx: CodeToolContext): Promise<ToolExecution> {
  const source = str(args.pattern);
  if (!source) return { result: "pattern is required.", isError: true };
  let re: RegExp;
  try {
    re = new RegExp(source, `${args.case_insensitive ? "i" : ""}${args.multiline ? "s" : ""}g`);
  } catch (e) {
    return { result: `Not a valid regular expression: ${(e as Error).message}`, isError: true };
  }
  const mode = (str(args.output_mode) || "files_with_matches") as "files_with_matches" | "content" | "count";
  const limit = Math.max(1, Number(args.head_limit) || (mode === "content" ? 300 : 200));
  const ctxLines = Math.max(0, Math.min(10, Number(args.context) || 0));
  const fileGlob = args.glob ? globToRegExp(str(args.glob)) : null;
  const scope = args.path ? normalizeProjectPath(args.path) : undefined;

  // On a real machine the runner searches the disk itself (ripgrep when
  // installed) instead of every file crossing to the browser to be read.
  const remote = (ctx.ws as Workspace & {
    grep?: (q: { pattern: string; path?: string; glob?: string; ignoreCase?: boolean; maxResults?: number }) => Promise<{ path: string; line: number; text: string }[]>;
  }).grep;
  if (remote && !args.multiline && !ctxLines) {
    let hits: { path: string; line: number; text: string }[];
    try {
      hits = await remote({ pattern: source, path: scope, glob: args.glob ? str(args.glob) : undefined, ignoreCase: !!args.case_insensitive, maxResults: 2_000 });
    } catch (e) {
      return { result: (e as Error).message, isError: true };
    }
    if (!hits.length) return { result: `No matches for /${source}/.`, display: "0 matches" };
    const files = [...new Set(hits.map((h) => h.path))];
    const lines =
      mode === "content"
        ? hits.map((h) => `${h.path}:${h.line}: ${h.text}`)
        : mode === "count"
          ? files.map((f) => `${f}:${hits.filter((h) => h.path === f).length}`)
          : files;
    const cut = lines.length > limit ? `\n… (stopped at ${limit}; narrow with path or glob)` : "";
    return {
      result: cap(lines.slice(0, limit).join("\n")) + cut,
      display: mode === "files_with_matches" ? `${files.length} files` : `${hits.length} matches in ${files.length} files`,
    };
  }

  const files = (await ctx.ws.listFiles())
    .filter((f) => isTextPath(f.path) && f.size <= 1_000_000)
    .filter((f) => !scope || f.path === scope || f.path.startsWith(`${scope}/`))
    .filter((f) => !fileGlob || fileGlob.test(f.path));

  const out: string[] = [];
  let matchedFiles = 0;
  let total = 0;
  for (const f of files) {
    let text: string;
    try {
      text = await ctx.ws.readFile(f.path);
    } catch {
      continue;
    }
    if (args.multiline) {
      re.lastIndex = 0;
      const n = [...text.matchAll(re)].length;
      if (!n) continue;
      matchedFiles++;
      total += n;
      if (mode === "count") out.push(`${f.path}:${n}`);
      else if (mode === "files_with_matches") out.push(f.path);
      else {
        for (const m of text.matchAll(re)) {
          const line = text.slice(0, m.index).split("\n").length;
          out.push(`${f.path}:${line}: ${m[0].slice(0, 300).replace(/\n/g, "⏎")}`);
        }
      }
    } else {
      const lines = text.split("\n");
      const hits: number[] = [];
      for (let i = 0; i < lines.length; i++) {
        re.lastIndex = 0;
        if (re.test(lines[i])) hits.push(i);
      }
      if (!hits.length) continue;
      matchedFiles++;
      total += hits.length;
      if (mode === "count") out.push(`${f.path}:${hits.length}`);
      else if (mode === "files_with_matches") out.push(f.path);
      else {
        let last = -1;
        for (const h of hits) {
          const from = Math.max(0, h - ctxLines, last + 1);
          if (ctxLines && last >= 0 && from > last + 1) out.push("--");
          for (let i = from; i <= Math.min(lines.length - 1, h + ctxLines); i++) {
            const sep = i === h ? ":" : "-";
            out.push(`${f.path}:${i + 1}${sep} ${lines[i].slice(0, 500)}`);
            last = i;
          }
        }
      }
    }
    if (out.length >= limit) break;
  }
  if (!out.length) return { result: `No matches for /${source}/.`, display: "0 matches" };
  const cut = out.length > limit ? `\n… (stopped at ${limit}; narrow with path or glob)` : "";
  return {
    result: cap(out.slice(0, limit).join("\n")) + cut,
    display: mode === "count" || mode === "content" ? `${total} matches in ${matchedFiles} files` : `${matchedFiles} files`,
  };
}
