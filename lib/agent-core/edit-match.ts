/**
 * Finding the text an edit means to replace.
 *
 * Exact string replacement is the edit format most models handle best, and its
 * one weakness is that "exact" is stricter than models are: they straighten a
 * curly quote, drop trailing spaces, lose a level of indentation, or copy the
 * line numbers the file was shown with. Refusing those costs a round each time,
 * and after one failed edit a model's odds of ever landing it drop sharply.
 *
 * So the search runs through a short list of readings, each looser than the
 * last, and stops at the first that finds the text. Every reading is a
 * mechanical difference in how the same text was typed. Nothing here accepts
 * text that is merely similar: that is used only to show the model what the
 * file really says, because a wrong edit applied silently costs far more than
 * one that is asked for again.
 *
 * Pure.
 */

export interface EditRequest {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

export type EditOutcome =
  | {
      ok: true;
      content: string;
      count: number;
      /** How the text was found. Anything but "exact" is worth telling the model. */
      how: "exact" | "punctuation" | "whitespace" | "indentation" | "line numbers";
    }
  | { ok: false; error: string };

/** Characters models swap for their plain equivalents, one for one so offsets hold. */
const PLAIN: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'",
  "\u201c": '"', "\u201d": '"', "\u201e": '"',
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2212": "-",
  "\u00a0": " ", "\u2002": " ", "\u2003": " ", "\u2009": " ", "\u202f": " ",
};
const PLAIN_RE = /[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u2010-\u2014\u2212\u00a0\u2002\u2003\u2009\u202f]/g;

const plain = (s: string) => s.replace(PLAIN_RE, (c) => PLAIN[c] ?? c);
const indentOf = (l: string) => /^[ \t]*/.exec(l)![0];
const LINE_PREFIX = /^\s*\d+(?:\t|\s*[|│→]\s?)/;

/** Every place `needle` starts in `hay`, without overlaps. */
function occurrences(hay: string, needle: string): number[] {
  const at: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) at.push(i);
  return at;
}

const lineAt = (s: string, offset: number) => s.slice(0, offset).split("\n").length;

/** Take off line numbers copied from a file listing, if every line has one. */
export function stripLineNumbers(s: string): string | null {
  const lines = s.split("\n");
  const body = lines.filter((l) => l.trim());
  if (!body.length || !body.every((l) => LINE_PREFIX.test(l))) return null;
  return lines.map((l) => l.replace(LINE_PREFIX, "")).join("\n");
}

interface LineHit {
  /** Index of the first matching line. */
  at: number;
  /** What to put in front of each line of the replacement (or take off it). */
  shift: { add: string; remove: string };
}

/** Whole-line matches, ignoring trailing whitespace and optionally a uniform change of indentation. */
function lineMatches(file: string[], old: string[], indentation: boolean): LineHit[] {
  const hits: LineHit[] = [];
  const want = old.map((l) => plain(l).trimEnd());
  if (!want.some((l) => l.trim())) return hits;
  outer: for (let i = 0; i + want.length <= file.length; i++) {
    let shift: LineHit["shift"] | null = null;
    for (let j = 0; j < want.length; j++) {
      const have = plain(file[i + j]).trimEnd();
      if (!want[j].trim()) {
        if (have) continue outer;
        continue;
      }
      if (have.trimStart() !== want[j].trimStart()) continue outer;
      if (!indentation && have !== want[j]) continue outer;
      const a = indentOf(have);
      const b = indentOf(want[j]);
      const s = a.endsWith(b)
        ? { add: a.slice(0, a.length - b.length), remove: "" }
        : b.endsWith(a)
          ? { add: "", remove: b.slice(0, b.length - a.length) }
          : null;
      if (!s) continue outer;
      if (shift && (shift.add !== s.add || shift.remove !== s.remove)) continue outer;
      shift = s;
    }
    hits.push({ at: i, shift: shift ?? { add: "", remove: "" } });
    i += want.length - 1;
  }
  return hits;
}

function reindent(lines: string[], shift: LineHit["shift"]): string[] {
  return lines.map((l) => {
    if (!l.trim()) return l;
    if (shift.add) return shift.add + l;
    if (shift.remove && l.startsWith(shift.remove)) return l.slice(shift.remove.length);
    return l;
  });
}

/** 0..1: how alike two lines are, by the pairs of characters they share. */
function likeness(a: string, b: string): number {
  const x = a.trim();
  const y = b.trim();
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) {
    const p = x.slice(i, i + 2);
    pairs.set(p, (pairs.get(p) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const p = y.slice(i, i + 2);
    const n = pairs.get(p) ?? 0;
    if (n > 0) {
      shared++;
      pairs.set(p, n - 1);
    }
  }
  return (2 * shared) / (x.length + y.length - 2);
}

const MAX_SHOWN = 12;
const MAX_SCANNED = 6_000;

/** The stretch of the file most like the text asked for, or null when nothing is. */
export function nearestText(content: string, old: string): { from: number; to: number; text: string } | null {
  const file = content.split("\n").slice(0, MAX_SCANNED);
  const want = old.split("\n").filter((l, i, all) => l.trim() || (i > 0 && i < all.length - 1)).slice(0, 40);
  if (!want.length) return null;
  let best = { score: 0, at: -1 };
  for (let i = 0; i < file.length; i++) {
    let score = 0;
    let n = 0;
    for (let j = 0; j < want.length && i + j < file.length; j++) {
      if (!want[j].trim()) continue;
      score += likeness(file[i + j], want[j]);
      n++;
    }
    const mean = n ? score / Math.max(n, want.filter((l) => l.trim()).length) : 0;
    if (mean > best.score) best = { score: mean, at: i };
  }
  if (best.at < 0 || best.score < 0.45) return null;
  const from = Math.max(0, best.at - 1);
  const to = Math.min(file.length, Math.max(from + 1, best.at + Math.min(want.length, MAX_SHOWN - 2) + 1));
  const text = file
    .slice(from, to)
    .map((l, i) => `${String(from + i + 1).padStart(4, " ")}\t${l.slice(0, 300)}`)
    .join("\n");
  return { from: from + 1, to, text };
}

/** What the calling tool names its parameters, so an error names something the model can send. */
export interface EditWords {
  old: string;
  next: string;
  /** Whether the tool has `replace_all`. */
  all: boolean;
}

const CODE_WORDS: EditWords = { old: "old_string", next: "new_string", all: true };
/** Chat's file and artifact tools. */
export const CHAT_WORDS: EditWords = { old: "old_str", next: "new_str", all: false };

function ambiguous(path: string, lines: number[], w: EditWords): EditOutcome {
  const where = lines.slice(0, 6).join(", ") + (lines.length > 6 ? ", …" : "");
  return {
    ok: false,
    error:
      `${w.old} appears ${lines.length} times in ${path} (lines ${where}). ` +
      `Include more surrounding lines to make it unique${w.all ? ", or set replace_all" : ""}.`,
  };
}

/** Apply one edit, or say why it cannot be applied and what the file says there instead. */
export function applyEditTo(source: string, edit: EditRequest, path: string, w: EditWords = CODE_WORDS): EditOutcome {
  if (!edit.old_string) {
    return { ok: false, error: `${w.old} may not be empty: it is the exact text to replace.${w.all ? " To create a file use write_file." : ""}` };
  }
  if (edit.old_string === edit.new_string) {
    return { ok: false, error: `${w.old} and ${w.next} are the same; nothing to change.` };
  }

  // Matched on a view with plain line endings, then given the file's own back.
  const crlf = source.includes("\r\n");
  const content = crlf ? source.replace(/\r\n/g, "\n") : source;
  const oldStr = edit.old_string.replace(/\r\n/g, "\n");
  const newStr = edit.new_string.replace(/\r\n/g, "\n");
  const done = (next: string, count: number, how: Extract<EditOutcome, { ok: true }>["how"]): EditOutcome => ({
    ok: true,
    content: crlf ? next.replace(/\n/g, "\r\n") : next,
    count,
    how,
  });

  const splice = (at: number[], length: number, replacement: string) => {
    let out = "";
    let from = 0;
    for (const i of at) {
      out += content.slice(from, i) + replacement;
      from = i + length;
    }
    return out + content.slice(from);
  };

  const attempt = (find: string, put: string, numbered: boolean): EditOutcome | null => {
    const exact = occurrences(content, find);
    if (exact.length === 1 || (exact.length > 1 && edit.replace_all)) {
      return done(splice(exact, find.length, put), exact.length, numbered ? "line numbers" : "exact");
    }
    if (exact.length > 1) return ambiguous(path, exact.map((i) => lineAt(content, i)), w);

    const loose = occurrences(plain(content), plain(find));
    if (loose.length === 1 || (loose.length > 1 && edit.replace_all)) {
      return done(splice(loose, find.length, put), loose.length, numbered ? "line numbers" : "punctuation");
    }
    if (loose.length > 1) return ambiguous(path, loose.map((i) => lineAt(content, i)), w);

    // Whole lines from here on. A newline at either end is layout.
    const fileLines = content.split("\n");
    const trimmed = find.replace(/^\n+|\n+$/g, "");
    const putTrimmed = put.replace(/^\n+|\n+$/g, "");
    for (const indentation of [false, true]) {
      const hits = lineMatches(fileLines, trimmed.split("\n"), indentation);
      if (!hits.length) continue;
      if (hits.length > 1 && !edit.replace_all) return ambiguous(path, hits.map((h) => h.at + 1), w);
      const size = trimmed.split("\n").length;
      const next = [...fileLines];
      for (const h of [...hits].reverse()) {
        const lines = putTrimmed ? reindent(putTrimmed.split("\n"), h.shift) : [];
        next.splice(h.at, size, ...lines);
      }
      return done(next.join("\n"), hits.length, numbered ? "line numbers" : indentation ? "indentation" : "whitespace");
    }
    return null;
  };

  const direct = attempt(oldStr, newStr, false);
  if (direct) return direct;

  const bare = stripLineNumbers(oldStr);
  if (bare !== null) {
    const r = attempt(bare, stripLineNumbers(newStr) ?? newStr, true);
    if (r) return r;
  }

  // Nothing matched. The most useful thing to say is what is there instead.
  if (newStr.trim().length > 12) {
    const already = content.indexOf(newStr);
    if (already >= 0) {
      return {
        ok: false,
        error:
          `${w.old} was not found in ${path}, and ${w.next} is already there at line ${lineAt(content, already)}. ` +
          `This edit may already have been made; check before sending it again.`,
      };
    }
  }
  const near = nearestText(content, bare ?? oldStr);
  return {
    ok: false,
    error:
      `${w.old} was not found in ${path}, so nothing was changed. ` +
      (near
        ? `The closest text is at lines ${near.from}-${near.to}:\n${near.text}\n\nCopy the text from the file exactly (without the line numbers) and send a corrected edit. Do not send the same ${w.old} again.`
        : `Nothing in the file is close to it. Read the file again before editing it, and do not send the same ${w.old} again.`),
  };
}
