/**
 * Glob patterns, for the `glob` and `grep` tools.
 *
 * The usual subset: `*` (within a segment), `**` (any number of segments),
 * `?`, `[abc]` and `{a,b}`. A pattern with no `/` matches the file name at any
 * depth, as `rg --glob` and `.gitignore` do, so `*.ts` finds every TypeScript
 * file rather than only the ones at the root.
 *
 * Pure. No dependency: the syntax needed is small and a wrong match here only
 * narrows a search.
 */

function escapeRe(c: string): string {
  return /[.+^$()|\\]/.test(c) ? `\\${c}` : c;
}

/** Expand `{a,b}` groups into separate patterns (nesting allowed). */
export function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{");
  if (open < 0) return [pattern];
  let depth = 0;
  for (let i = open; i < pattern.length; i++) {
    if (pattern[i] === "{") depth++;
    else if (pattern[i] === "}" && --depth === 0) {
      const inner = pattern.slice(open + 1, i);
      const parts: string[] = [];
      let d = 0;
      let start = 0;
      for (let j = 0; j < inner.length; j++) {
        if (inner[j] === "{") d++;
        else if (inner[j] === "}") d--;
        else if (inner[j] === "," && d === 0) {
          parts.push(inner.slice(start, j));
          start = j + 1;
        }
      }
      parts.push(inner.slice(start));
      const head = pattern.slice(0, open);
      const tail = pattern.slice(i + 1);
      return parts.flatMap((p) => expandBraces(head + p + tail));
    }
  }
  return [pattern];
}

function toRegExpSource(pattern: string): string {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        // `**/` matches zero or more whole segments; a trailing `**` matches the rest.
        if (pattern[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "[") {
      const close = pattern.indexOf("]", i + 1);
      if (close < 0) {
        re += "\\[";
      } else {
        let cls = pattern.slice(i + 1, close).replace(/\\/g, "\\\\");
        if (cls.startsWith("!")) cls = `^${cls.slice(1)}`;
        re += `[${cls}]`;
        i = close;
      }
    } else {
      re += escapeRe(c);
    }
  }
  return re;
}

/** Compile a glob to one RegExp over project-relative paths. */
export function globToRegExp(pattern: string): RegExp {
  const clean = pattern.trim().replace(/^\.\//, "").replace(/^\/+/, "");
  const sources = expandBraces(clean).map((p) => {
    const src = toRegExpSource(p);
    return p.includes("/") ? src : `(?:.*/)?${src}`;
  });
  return new RegExp(`^(?:${sources.join("|")})$`);
}

export function matchGlob(pattern: string, path: string): boolean {
  return globToRegExp(pattern).test(path);
}
