/** What a model is told about the project it works in, in Chat and in Code alike. */

import { estimateTokens } from "@/lib/chat/chunk";
import type { ProjectText } from "./files";
import { searchFiles, type Passage } from "./search";

export interface Knowledge {
  name: string;
  instructions: string;
  /** What Atlas was asked to remember about this project. */
  notes: readonly string[];
  files: readonly ProjectText[];
  /** What coding tasks work on. Only for Chat: Code has it in front of it. */
  code?: readonly ProjectText[];
}

export interface Described {
  /** Its instructions and notes. */
  rules: string;
  /** Its files, or their names and what in them fits the question. */
  files: string;
  /** Which of them it was given: a name, or a name and the place. */
  given: string[];
  /** What there is to search, when it was not all read out. */
  toSearch: ProjectText[];
}

/** More than this is searched, not read out: every step of a turn would carry it again. */
const MOST_TOKENS = 30_000;
/** Nor may it take more than this part of what the model can read at once. */
const MOST_OF_WINDOW = 0.25;
const MOST_NAMES = 60;

export const formatPassages = (found: readonly Passage[]): string =>
  found.map((p) => `<document name="${p.file}" part="${p.where}">\n${p.text}\n</document>`).join("\n\n");

/** "book.pdf, page 90", once for each file: the place that fits best. */
export const placesOf = (found: readonly Passage[]): string[] => [...new Map([...found].reverse().map((p) => [p.file, p.where && p.where !== "all" ? `${p.file}, ${p.where}` : p.file])).values()].reverse();

const names = (files: readonly ProjectText[]): string =>
  [
    ...files.slice(0, MOST_NAMES).map((f) => `- ${f.name} (${f.text.length.toLocaleString("en-US")} characters)`),
    ...(files.length > MOST_NAMES ? [`- and ${files.length - MOST_NAMES} more, which the search finds`] : []),
  ].join("\n");

/**
 * Small files are given whole. Of more than that the model gets the names and
 * the passages the question is about, and the tools to look further.
 */
export function describeProject(k: Knowledge, question: string, window = 128_000): Described {
  const rules = [
    k.instructions.trim(),
    k.notes.length ? `What you were asked to remember about this project:\n${k.notes.map((n) => `- ${n}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const files = k.files.filter((f) => f.text.trim());
  const code = (k.code ?? []).filter((f) => f.text.trim());

  const tokens = files.reduce((n, f) => n + estimateTokens(f.text), 0);
  const whole = tokens <= Math.min(MOST_TOKENS, window * MOST_OF_WINDOW);
  const toSearch = [...(whole ? [] : files), ...code];
  const parts: string[] = [];
  const given = whole ? files.map((f) => f.name) : [];
  if (whole && files.length) {
    parts.push(`The files of the project “${k.name}”:\n\n${files.map((f) => `<document name="${f.name}">\n${f.text.trim()}\n</document>`).join("\n\n")}`);
  }
  if (toSearch.length) {
    if (!whole) parts.push(`The files of the project “${k.name}” are too long to read out here:\n${names(files)}`);
    if (code.length) parts.push(`The project's code, which you can read here and Atlas Code can change:\n${names(code)}`);
    parts.push(
      "Look things up in them with search_documents, and read on with read_document. " +
        "Say which file, and which page or lines, an answer is from. If they do not say it, say so; never fill it in.",
    );
    const found = searchFiles(toSearch, question);
    if (found.length) parts.push(`Passages that may be about the question:\n\n${formatPassages(found)}`);
    given.push(...placesOf(found));
  }
  return { rules, files: parts.join("\n\n"), given, toSearch };
}
