/**
 * Making sense of a tool call that is almost right.
 *
 * Open models get the call wrong in a small number of predictable ways: the
 * tool's name in another product's spelling (`Read`, `str_replace_editor`), a
 * parameter under another product's name (`file_path`, `old_str`), a number
 * sent as a string, an array sent as JSON text, a newline left unescaped inside
 * a string. Every one of those used to cost a round, and three in a row looked
 * to the user like an agent that cannot do anything.
 *
 * Two rules keep this from guessing:
 *
 *  - A repair is made only when the tool's own schema leaves one reading. A
 *    name that could mean two offered tools is not mapped, it is explained.
 *  - A call that changes something is never completed. If its JSON was cut off,
 *    closing the brackets would write half a file and call it done.
 *
 * Whatever cannot be repaired is answered with an error that says what was
 * wrong and what the call should look like. Pure.
 */

import { isPlainObject, parseLooseJson, repairEscapes, stripTrailingCommas, tryJson } from "./protocol/loose-json";

/** Structural twin of the router's `ToolDef`. */
export interface RepairToolDef {
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

export interface RepairedCall {
  /** An offered tool's name, or the model's own when nothing fits. */
  name: string;
  /** Always a valid JSON object: providers reject a transcript holding anything else. */
  arguments: string;
  /** What was put right, in words the model can learn from. */
  notes: string[];
  /** Set when the call must not run. This is the answer to give the model. */
  error?: string;
}

interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
}

const canon = (s: string) =>
  s
    .toLowerCase()
    .replace(/^(?:functions?|tools?|default_api|default|api)[.:/]/, "")
    .replace(/[^a-z0-9]/g, "");

/**
 * What other agents call the same tool, in canonical form. Used only when the
 * real tool was offered and no other offered tool claims the same name.
 */
const TOOL_ALIASES: Record<string, readonly string[]> = {
  read_file: ["read", "openfile", "viewfile", "view", "cat", "readtextfile", "getfile", "readfiles", "getfilecontents"],
  write_file: ["write", "createfile", "writetofile", "savefile", "newfile", "create", "overwritefile", "writetextfile"],
  edit_file: [
    "edit", "strreplace", "strreplaceeditor", "strreplacebasededittool", "replaceinfile", "replace",
    "searchreplace", "searchandreplace", "applyedit", "updatefile", "modifyfile", "patchfile", "replacestring", "editblock",
  ],
  multi_edit: ["multiedit", "multistrreplace", "multiplereplace", "multireplace", "multireplacestring"],
  delete_file: ["delete", "removefile", "remove", "rm", "unlink"],
  list_files: ["ls", "list", "listdir", "listdirectory", "dir", "tree", "listfolder", "readdir"],
  glob: ["findfiles", "findfile", "fileglob", "globsearch", "filesearch", "globfiles", "find"],
  grep: ["search", "searchfiles", "ripgrep", "rg", "grepsearch", "codesearch", "searchcode", "searchtext", "searchfilecontent", "searchinfiles"],
  bash: [
    "shell", "runcommand", "executecommand", "runterminalcmd", "runterminalcommand", "terminal", "exec", "execute",
    "runshellcommand", "runinterminal", "runbash", "executebash", "powershell", "sh", "cmd", "command", "run", "runinbackground",
  ],
  bash_output: ["bashoutput", "readshell", "getcommandoutput", "readterminal", "getterminaloutput", "taskoutput", "readoutput"],
  kill_shell: ["killbash", "killprocess", "stopcommand", "stopshell", "taskstop", "kill"],
  run_python: ["python", "executepython", "pythonexec", "codeinterpreter", "runpythoncode", "ipython", "codeexecution"],
  todo_write: ["todowrite", "todo", "updatetodos", "writetodos", "todolist", "updateplan", "updatetodolist", "managetodolist"],
  task: ["agent", "subagent", "spawnagent", "delegate", "dispatchagent", "runsubagent", "newtask", "launchagent"],
  ask_user: ["askuserquestion", "askfollowupquestion", "askquestion", "question", "askhuman", "requestuserinput"],
  exit_plan_mode: ["exitplan", "submitplan", "presentplan", "planexit", "finishplan"],
  web_search: ["websearch", "searchweb", "googlesearch", "internetsearch", "search", "bravesearch"],
  web_fetch: ["webfetch", "fetch", "fetchurl", "readurl", "openurl", "fetchwebpage", "readwebpage", "visitpage"],
  browser_open: ["openbrowser", "browsernavigate", "navigate", "openpage", "previewstart", "openpreview", "browser", "preview", "launchbrowser", "browsergoto", "goto"],
  browser_look: ["browsersnapshot", "browserscreenshot", "screenshot", "takescreenshot", "readpage", "snapshot", "browserread", "getpagetext", "browserconsole", "readconsole", "browserview"],
  browser_act: ["browserclick", "click", "browsertype", "browserfill", "browserpress", "browserinteract", "browseraction", "clickelement", "browseruse", "computer"],
  browser_eval: ["browserevaluate", "evaluate", "browserexecute", "browserrun", "javascripttool", "evaluatejavascript", "runjavascript", "executejavascript", "browserjs"],
};

/**
 * Names that mean one command of a tool that has several. A chat has a single
 * tool for its files, and a model that has worked with an editor asks for
 * `write_file` all the same.
 */
const AS_COMMAND: Record<string, Record<string, string>> = {
  workspace: { write_file: "create", edit_file: "str_replace", multi_edit: "str_replace", read_file: "view", list_files: "view", delete_file: "delete" },
};

function asCommand(name: string, offered: readonly string[]): { tool: string; command: string } | null {
  const key = canon(name);
  for (const [tool, commands] of Object.entries(AS_COMMAND)) {
    if (!offered.includes(tool)) continue;
    const means = Object.entries(commands).find(([n]) => canon(n) === key || TOOL_ALIASES[n]?.includes(key));
    if (means) return { tool, command: means[1] };
  }
  return null;
}

/** The same, for parameters. Applied only when the real one is missing and the alias is not itself a parameter. */
const PARAM_ALIASES: Record<string, readonly string[]> = {
  path: [
    "file_path", "filepath", "filename", "file_name", "file", "target_file", "relative_path", "relative_workspace_path",
    "absolute_path", "uri", "directory", "dir", "dir_path", "folder",
  ],
  content: ["contents", "file_text", "file_content", "text", "body", "data", "code", "new_content"],
  old_string: ["old_str", "old_text", "oldtext", "old", "search", "find", "original", "oldstring", "old_content", "search_text"],
  new_string: ["new_str", "new_text", "newtext", "new", "replace", "replacement", "updated", "newstring", "new_content", "replace_text"],
  old_str: ["old_string", "old_text", "old", "search", "find", "original", "old_content", "search_text"],
  new_str: ["new_string", "new_text", "new", "replace", "replacement", "updated", "new_content", "replace_text"],
  old_path: ["from", "source", "from_path", "src"],
  new_path: ["to", "destination", "to_path", "dest", "new_name"],
  replace_all: ["replaceall", "all", "global", "allow_multiple"],
  edits: ["changes", "replacements", "modifications", "edit"],
  command: ["cmd", "shell_command", "bash_command", "script", "bash", "input", "commands"],
  cwd: ["workdir", "working_directory", "working_dir", "directory", "dir"],
  timeout_ms: ["timeout"],
  run_in_background: ["background", "is_background", "in_background", "isbackground"],
  pattern: ["query", "regex", "glob_pattern", "search_term", "search", "file_pattern", "glob"],
  todos: ["items", "todo_list", "todolist", "tasks", "list", "plan"],
  prompt: ["task", "instructions", "message", "goal", "description"],
  question: ["prompt", "text", "message", "query"],
  options: ["choices", "answers"],
  query: ["q", "search_query", "search_term", "search", "term", "keywords"],
  url: ["uri", "link", "href", "address"],
  code: ["script", "source", "python", "content", "python_code"],
  shell_id: ["id", "bash_id", "task_id", "process_id", "pid", "terminal_id"],
  limit: ["num_lines", "line_count", "max_lines", "lines"],
  offset: ["start_line", "line_start", "start", "from_line"],
  subagent_type: ["agent_type", "role", "agent", "type"],
  plan: ["content", "text", "markdown", "body"],
};

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 4) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** The offered tool a name refers to, or null when it is unknown or could be two. */
export function resolveToolName(name: string, offered: readonly string[]): string | null {
  if (offered.includes(name)) return name;
  const key = canon(name);
  if (!key) return null;
  const same = offered.filter((n) => canon(n) === key);
  if (same.length === 1) return same[0];
  if (same.length > 1) return null;
  const alias = offered.filter((n) => TOOL_ALIASES[n]?.includes(key));
  return alias.length === 1 ? alias[0] : null;
}

/** The answer to a call that names no tool: the nearest names, then all of them. */
export function unknownToolMessage(name: string, offered: readonly string[]): string {
  const key = canon(name);
  const near = offered
    .map((n) => ({ n, d: distance(key, canon(n)) }))
    .filter((x) => x.d <= 3 || (key.length > 3 && canon(x.n).includes(key)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.n);
  const shown = offered.slice(0, 40).join(", ");
  return (
    `There is no tool called "${name}", so nothing was run.` +
    (near.length ? ` Did you mean ${near.join(" or ")}?` : "") +
    ` The tools you have are: ${shown}${offered.length > 40 ? ", …" : ""}.`
  );
}

// ── Arguments ───────────────────────────────────────────────────────────────

/** Parse arguments, using only repairs that lose nothing. */
function parseLossless(raw: string): { value?: Record<string, unknown>; repaired: boolean; why?: string } {
  const s = raw.trim();
  if (!s) return { value: {}, repaired: false };
  let why = "";
  try {
    const v: unknown = JSON.parse(s);
    if (isPlainObject(v)) return { value: v, repaired: false };
    // Encoded twice.
    if (typeof v === "string") {
      const inner = parseLossless(v);
      if (inner.value) return { value: inner.value, repaired: true };
    }
    if (Array.isArray(v) && v.length === 1 && isPlainObject(v[0])) return { value: v[0], repaired: true };
    return { repaired: false, why: "expected a JSON object" };
  } catch (e) {
    why = (e as Error).message;
  }
  const unfenced = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const candidates = [unfenced, repairEscapes(unfenced)];
  candidates.push(...candidates.map((c) => stripTrailingCommas(c)));
  for (const c of candidates) {
    const v = tryJson(c);
    if (isPlainObject(v)) return { value: v, repaired: true };
  }
  return { repaired: false, why };
}

const typeOf = (s?: Schema): string => (Array.isArray(s?.type) ? (s!.type as string[])[0] : (s?.type as string)) ?? "";

/** Bring one value into line with its schema, where the schema leaves no doubt. */
function coerce(value: unknown, schema: Schema | undefined, at: string, notes: string[]): unknown {
  const type = typeOf(schema);
  switch (type) {
    case "number":
    case "integer":
      if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
      return value;
    case "boolean":
      if (typeof value === "string" && /^(true|false)$/i.test(value.trim())) return value.trim().toLowerCase() === "true";
      return value;
    case "array": {
      let v = value;
      if (typeof v === "string") {
        const parsed = tryJson(v) ?? tryJson(repairEscapes(v));
        if (Array.isArray(parsed)) {
          notes.push(`send ${at} as an array, not as text`);
          v = parsed;
        } else if (typeOf(schema?.items) === "string") v = [v];
      } else if (isPlainObject(v)) v = [v];
      if (Array.isArray(v)) return v.map((x) => coerce(x, schema?.items, at, notes));
      return v;
    }
    case "object": {
      let v = value;
      if (typeof v === "string") {
        const parsed = tryJson(v) ?? tryJson(repairEscapes(v));
        if (isPlainObject(parsed)) v = parsed;
      }
      return isPlainObject(v) ? coerceObject(v, schema!, at, notes) : v;
    }
    case "string": {
      if (Array.isArray(schema?.enum) && typeof value === "string" && !schema!.enum.includes(value)) {
        const hit = schema!.enum.find((e) => typeof e === "string" && canon(e) === canon(value));
        if (hit !== undefined) return hit;
      }
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      // `package.json` written as an object instead of as text.
      if (isPlainObject(value) || Array.isArray(value)) return JSON.stringify(value, null, 2);
      return value;
    }
    default:
      return value;
  }
}

function coerceObject(input: Record<string, unknown>, schema: Schema, at: string, notes: string[]): Record<string, unknown> {
  const props = schema.properties;
  if (!props) return input;
  const required = new Set(schema.required ?? []);
  const out: Record<string, unknown> = { ...input };

  // Names first, so the coercion below sees the right schema.
  for (const key of Object.keys(props)) {
    if (out[key] !== undefined && out[key] !== null) continue;
    const from = Object.keys(out).find(
      (k) => !(k in props) && (canon(k) === canon(key) || PARAM_ALIASES[key]?.some((a) => canon(a) === canon(k))),
    );
    if (!from) continue;
    let v = out[from];
    // Other shells take seconds; ours takes milliseconds.
    if (key === "timeout_ms" && Number(v) > 0 && Number(v) <= 900) v = Number(v) * 1_000;
    out[key] = v;
    delete out[from];
    notes.push(`the parameter is called "${key}", not "${from}"`);
  }

  for (const [key, value] of Object.entries(out)) {
    const s = props[key];
    if (!s) continue;
    if (value === null && !required.has(key)) {
      delete out[key];
      continue;
    }
    out[key] = coerce(value, s, at ? `${at}.${key}` : key, notes);
  }
  return out;
}

/** "path (string), content (string), overwrite (boolean, optional)". */
export function describeParameters(schema: Schema | undefined): string {
  const required = new Set(schema?.required ?? []);
  return Object.entries(schema?.properties ?? {})
    .map(([k, s]) => `${k} (${typeOf(s) || "any"}${required.has(k) ? "" : ", optional"})`)
    .join(", ");
}

export interface RepairOptions {
  /**
   * The call only looks at things, so brackets left open may be closed. Never
   * set it for a call that writes, runs or sends anything.
   */
  readOnly?: boolean;
}

/** Turn what the model sent into a call that can run, or into the reason it cannot. */
export function repairCall(
  name: string,
  rawArgs: string,
  defs: readonly RepairToolDef[],
  opts: RepairOptions = {},
): RepairedCall {
  const offered = defs.map((d) => d.function.name);
  const resolved = resolveToolName(name, offered);
  if (!resolved) {
    const parsed = parseLossless(rawArgs);
    const as = parsed.value ? asCommand(name, offered) : null;
    if (as) {
      const args: Record<string, unknown> = { ...parsed.value, command: as.command };
      const makes = as.command === "create";
      if (makes && args.file_text === undefined) {
        const key = ["content", ...PARAM_ALIASES.content].find((k) => typeof args[k] === "string");
        if (key) {
          args.file_text = args[key];
          delete args[key];
        }
      }
      const done = repairCall(as.tool, JSON.stringify(args), defs, opts);
      return { ...done, notes: [makes ? "a new file is written in your reply, as a fenced block with its path" : `that is the command "${as.command}" of "${as.tool}"`, ...done.notes] };
    }
    return {
      name,
      arguments: JSON.stringify(parsed.value ?? {}),
      notes: [],
      error: unknownToolMessage(name, offered),
    };
  }

  const notes: string[] = [];
  if (canon(resolved) !== canon(name)) notes.push(`the tool is called "${resolved}", not "${name}"`);
  const schema = (defs.find((d) => d.function.name === resolved)?.function.parameters ?? {}) as Schema;

  const parsed = parseLossless(rawArgs);
  let value = parsed.value;
  if (!value && opts.readOnly) {
    const loose = parseLooseJson(repairEscapes(rawArgs));
    if (isPlainObject(loose)) value = loose;
  }
  if (!value) {
    return {
      name: resolved,
      arguments: "{}",
      notes,
      error:
        `The arguments for ${resolved} were not valid JSON (${parsed.why ?? "could not be read"}), so it was not run. ` +
        `Send the call again as one JSON object with: ${describeParameters(schema) || "no parameters"}. ` +
        `Escape newlines as \\n, quotes as \\" and backslashes as \\\\ inside strings.`,
    };
  }

  const fixed = coerceObject(value, schema, "", notes);
  const missing = (schema.required ?? []).filter((k) => fixed[k] === undefined || fixed[k] === null);
  if (missing.length) {
    return {
      name: resolved,
      arguments: JSON.stringify(fixed),
      notes,
      error:
        `${resolved} was not run: it needs ${missing.map((m) => `"${m}"`).join(" and ")}. ` +
        `It takes ${describeParameters(schema)}.`,
    };
  }

  // Untouched calls keep the model's own bytes, so nothing about a call that
  // was already right changes on the way through.
  const same = !parsed.repaired && !!parsed.value && JSON.stringify(fixed) === JSON.stringify(parsed.value);
  return { name: resolved, arguments: same ? rawArgs.trim() || "{}" : JSON.stringify(fixed), notes };
}

/** What is added to a repaired call's result, so the next one is right. */
export function repairNote(notes: readonly string[]): string {
  const unique = [...new Set(notes)];
  return unique.length ? `\n\n(Atlas corrected this call: ${unique.join("; ")}.)` : "";
}
