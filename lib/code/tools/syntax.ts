/**
 * Whether an edit broke the file.
 *
 * A dropped brace is the commonest way an edit goes wrong, and without this the
 * agent finds out rounds later, from a build log, by which time it has edited
 * three more files. Parsing takes milliseconds, so the edit's own result can say
 * so while the model still has the change in mind.
 *
 * Only a problem the edit introduced is reported: a file that did not parse
 * before may be in a dialect this parser does not know.
 */

export interface SyntaxProblem {
  line: number;
  message: string;
}

interface BabelParser {
  parse(code: string, options: Record<string, unknown>): unknown;
}

let parser: Promise<BabelParser | null> | undefined;

/** Babel is large, so it is fetched the first time a script file is edited. */
function loadParser(): Promise<BabelParser | null> {
  parser ??= import("@babel/standalone")
    .then((m) => {
      const mod = m as unknown as { packages?: { parser?: BabelParser }; default?: { packages?: { parser?: BabelParser } } };
      return mod.packages?.parser ?? mod.default?.packages?.parser ?? null;
    })
    .catch(() => null);
  return parser;
}

const SCRIPT = /\.(m|c)?(j|t)sx?$/i;

function pluginsFor(path: string): unknown[] {
  const ts = /\.(m|c)?tsx?$/i.test(path);
  // In a plain .ts file `<T>x` is a cast, so JSX must stay off there.
  const jsx = !ts || /x$/i.test(path);
  return [...(ts ? ["typescript"] : []), ...(jsx ? ["jsx"] : []), "decorators-legacy", "explicitResourceManagement", "importAttributes"];
}

async function scriptProblem(code: string, path: string): Promise<SyntaxProblem | null> {
  const babel = await loadParser();
  if (!babel) return null;
  try {
    babel.parse(code, {
      sourceType: /\.cjs$/i.test(path) ? "script" : "unambiguous",
      plugins: pluginsFor(path),
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowSuperOutsideMethod: true,
      allowUndeclaredExports: true,
      allowNewTargetOutsideFunction: true,
    });
    return null;
  } catch (e) {
    const err = e as { message?: string; loc?: { line?: number } };
    if (!err.loc?.line) return null;
    return { line: err.loc.line, message: (err.message ?? "Syntax error").replace(/\s*\(\d+:\d+\)\s*$/, "") };
  }
}

/** `//` comments and trailing commas are normal in these. */
const LOOSE_JSON = /(^|\/)(tsconfig|jsconfig)[^/]*\.json$|(^|\/)\.(vscode|devcontainer)\/|\.jsonc$|(^|\/)\.(eslintrc|babelrc)/i;

function jsonProblem(text: string): SyntaxProblem | null {
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    const message = (e as Error).message;
    const at = /position (\d+)/.exec(message);
    const named = /line (\d+)/.exec(message);
    const line = named ? Number(named[1]) : at ? text.slice(0, Number(at[1])).split("\n").length : text.split("\n").length;
    return { line, message: message.replace(/ in JSON at position.*$/, "").replace(/,? \(line.*$/, "") };
  }
}

/** Unbalanced braces in a stylesheet, outside strings and comments. */
function styleProblem(text: string, lineComments: boolean): SyntaxProblem | null {
  const open: number[] = [];
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return { line, message: "This comment is never closed" };
      line += text.slice(i, end).split("\n").length - 1;
      i = end + 1;
    } else if (lineComments && c === "/" && text[i + 1] === "/" && text[i - 1] !== ":") {
      const end = text.indexOf("\n", i);
      if (end < 0) break;
      i = end - 1;
    } else if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
      if (text[i] === "\n") line++;
    } else if (c === "{") open.push(line);
    else if (c === "}" && open.pop() === undefined) return { line, message: "This } has no matching {" };
  }
  return open.length ? { line: open[open.length - 1], message: "This { is never closed" } : null;
}

/** The inline scripts of a page. A single-file app is all inline script. */
async function pageProblem(html: string, path: string): Promise<SyntaxProblem | null> {
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const [, attrs, body] = m;
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && !/^(module|text\/javascript|application\/javascript|text\/babel|text\/jsx)$/.test(type)) continue;
    const found = await scriptProblem(body, type === "module" ? `${path}.mjs` : `${path}.js`);
    if (found) {
      const before = html.slice(0, (m.index ?? 0) + m[0].indexOf(body));
      return { line: before.split("\n").length - 1 + found.line, message: found.message };
    }
  }
  return null;
}

/** The first syntax error in a file, or null when it parses or is not a kind this knows. */
export async function syntaxProblem(path: string, text: string): Promise<SyntaxProblem | null> {
  if (text.length > 600_000) return null;
  if (SCRIPT.test(path)) return scriptProblem(text, path);
  if (/\.json$/i.test(path)) return LOOSE_JSON.test(path) || !text.trim() ? null : jsonProblem(text);
  if (/\.(css|scss|less)$/i.test(path)) return styleProblem(text, !/\.css$/i.test(path));
  if (/\.html?$/i.test(path)) return pageProblem(text, path);
  return null;
}

/** The syntax error an edit introduced, in words for the model. Empty when there is none. */
export async function describeBreakage(path: string, before: string | null, after: string): Promise<string> {
  const now = await syntaxProblem(path, after);
  if (!now) return "";
  if (before !== null && (await syntaxProblem(path, before))) return "";
  const lines = after.split("\n");
  const from = Math.max(1, now.line - 2);
  const shown = lines
    .slice(from - 1, now.line + 1)
    .map((l, i) => `${String(from + i).padStart(4)}${from + i === now.line ? " >" : "  "} ${l.slice(0, 200)}`)
    .join("\n");
  return `\n\nThis leaves a syntax error at line ${now.line}: ${now.message}.\n${shown}\nFix it before going on.`;
}
