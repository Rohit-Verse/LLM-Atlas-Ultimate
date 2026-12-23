/**
 * Reading JSON a model wrote.
 *
 * Repairs come in two strengths, and which one is allowed depends on what the
 * value is for. *Lossless* repairs change only how the text was escaped or
 * punctuated, so they are safe even for a file's contents. *Closing* repairs
 * supply an ending the model never wrote, so they are for values that are only
 * read: closing a half-written file and saving it is worse than failing.
 *
 * Pure.
 */

/** The first balanced `{…}` in `s`, respecting strings. Unbalanced input returns to the end. */
export function firstObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return s.slice(start);
}

/** The brackets left open at the end of `s`, and whether it ends inside a string. */
function openAt(s: string): { stack: string[]; inStr: boolean } {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  return { stack, inStr };
}

/** Close whatever a truncated JSON value left open. For values that are only read. */
export function closeOpen(s: string): string {
  const { stack, inStr } = openAt(s);
  let out = s;
  if (inStr) out += '"';
  out = out.replace(/[,:]\s*$/, (m) => (m.trim() === ":" ? ": null" : ""));
  while (stack.length) out += stack.pop();
  return out;
}

/** Remove commas before a closing bracket, leaving string contents alone. */
export function stripTrailingCommas(s: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      out += ch;
      if (ch === "\\") out += s[++i] ?? "";
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    if (ch === "," && /^\s*[}\]]/.test(s.slice(i + 1, i + 200))) continue;
    out += ch;
  }
  return out;
}

/**
 * Fix JSON that is wrong only in how it was escaped: raw newlines and tabs
 * inside a string, and escapes JSON does not have (`\d`, `\$`, `\'`). Nothing
 * is added or removed, so this is safe even for a file's contents.
 */
export function repairEscapes(s: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inStr) {
      if (ch === '"') inStr = true;
      out += ch;
      continue;
    }
    if (ch === "\\") {
      const next = s[i + 1];
      if (next === undefined) {
        out += ch;
        continue;
      }
      if (next === "u" && !/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
        out += "\\\\";
        continue;
      }
      if ('"\\/bfnrtu'.includes(next)) {
        out += ch + next;
        i++;
        continue;
      }
      // `\'` and `` \` `` are escapes in the languages models write; the rest
      // (`\d`, `\s`, `\$`) meant a literal backslash.
      if (next === "'" || next === "`") {
        out += next;
        i++;
        continue;
      }
      out += "\\\\";
      continue;
    }
    if (ch === '"') {
      inStr = false;
      out += ch;
      continue;
    }
    if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch < " ") out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return out;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function tryJson(s: string): unknown | undefined {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

const unfence = (s: string) =>
  s
    .trim()
    .replace(/^```(?:json|JSON)?\s*/, "")
    .replace(/```\s*$/, "")
    .trim();

/**
 * Parse with lossless repairs only: a code fence or prose around the value,
 * trailing commas, wrong escapes, and (when `finished`) closing brackets the
 * model left off after every string was complete. A value that ends inside a
 * string is never accepted.
 */
export function parseIntactJson(raw: string, finished = true): unknown | undefined {
  const bare = unfence(raw);
  for (const s of [bare, repairEscapes(bare)]) {
    const value = s.startsWith("[") ? s : firstObject(s);
    if (!value) continue;
    const tidy = stripTrailingCommas(value);
    const v = tryJson(value) ?? tryJson(tidy);
    if (v !== undefined) return v;
    if (!finished) continue;
    const { stack, inStr } = openAt(tidy);
    if (inStr || !stack.length || stack.length > 3) continue;
    const closed = tryJson(tidy + stack.reverse().join(""));
    if (closed !== undefined) return closed;
  }
  return undefined;
}

/**
 * Parse JSON a model wrote, tolerating the mistakes open models actually make:
 * a code fence around it, prose before or after, trailing commas, and a value
 * cut off before its closing brackets.
 */
export function parseLooseJson(raw: string): unknown | undefined {
  const trimmed = unfence(raw);
  const direct = tryJson(trimmed);
  if (direct !== undefined) return direct;
  const obj = trimmed.startsWith("[") ? trimmed : firstObject(trimmed);
  if (!obj) return undefined;
  const tidy = stripTrailingCommas(obj);
  return tryJson(obj) ?? tryJson(tidy) ?? tryJson(closeOpen(tidy));
}

/** Tool arguments as a JSON object string, repaired where possible; `{}` when hopeless. */
export function repairToolArguments(raw: string | undefined): { arguments: string; repaired: boolean; ok: boolean } {
  const s = (raw ?? "").trim();
  if (!s) return { arguments: "{}", repaired: false, ok: true };
  try {
    const v = JSON.parse(s);
    if (isPlainObject(v)) return { arguments: s, repaired: false, ok: true };
    // A string holding JSON: some models double-encode.
    if (typeof v === "string") {
      const inner = parseLooseJson(v);
      if (isPlainObject(inner)) return { arguments: JSON.stringify(inner), repaired: true, ok: true };
    }
    return { arguments: "{}", repaired: true, ok: false };
  } catch {
    const v = parseLooseJson(s);
    if (isPlainObject(v)) return { arguments: JSON.stringify(v), repaired: true, ok: true };
    return { arguments: "{}", repaired: true, ok: false };
  }
}
