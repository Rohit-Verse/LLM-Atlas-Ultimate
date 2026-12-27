/**
 * Attached files that are longer than what a message keeps of them.
 *
 * What fits is given whole. Of more than that the model gets the beginning, the
 * passages the question is about, and the tools to search it and read on, the
 * same ones that a project's files have.
 */
import { estimateTokens } from "@/lib/chat/chunk";
import { formatPassages, placesOf } from "@/lib/projects/knowledge";
import type { ProjectText } from "@/lib/projects/files";
import { pagesNamed, searchFiles } from "@/lib/projects/search";
import type { Attachment, ChatMessage } from "../types";

/** Every step of a turn carries it again, so by itself it may be no longer than this. */
const MOST_TOKENS = 30_000;
const MOST_OF_WINDOW = 0.25;
/** To sum up a report all of it has to be read, whichever way it gets there. */
const ALL_OF_IT = /\b(summar(y|i[sz]e|ies)|sum up|tl;?dr|overview|main (points|ideas|findings)|key (points|takeaways|findings)|takeaways|the (whole|entire|full)|all of (it|this|them)|everything in|from start to end|proof-?read|translate|review (it|this|the)|compare)\b/i;
const MOST_TOKENS_ALL = 110_000;
const MOST_OF_WINDOW_ALL = 0.55;
/** What stays in the message of a file that is searched. */
const BEGINNING = 6_000;

export interface LongFiles {
  /** The messages as the model gets them. */
  history: ChatMessage[];
  /** What its tools look through. */
  toSearch: ProjectText[];
  /** Which places in them it was given. */
  given: string[];
  /** What it is told of them, beside the messages. */
  block: string;
}

const isLong = (a: Attachment) => !!a.more && !a.failed && !a.pointed;

export async function longFiles(history: ChatMessage[], question: string, window: number, whole: (a: Attachment) => Promise<string | undefined>): Promise<LongFiles> {
  // Where a name was used twice, the later one.
  const long = new Map<string, Attachment>();
  for (const m of history) for (const a of m.attachments ?? []) if (isLong(a)) long.set(a.name, a);
  if (!long.size) return { history, toSearch: [], given: [], block: "" };

  const texts = new Map<string, string>();
  for (const a of long.values()) {
    const text = await whole(a);
    if (text) texts.set(a.id, text);
  }
  const all = ALL_OF_IT.test(question) || !question.trim();
  const room = all ? Math.min(MOST_TOKENS_ALL, window * MOST_OF_WINDOW_ALL) : Math.min(MOST_TOKENS, window * MOST_OF_WINDOW);
  const fits = [...texts.values()].reduce((n, t) => n + estimateTokens(t), 0) <= room;
  const toSearch = fits ? [] : [...long.values()].flatMap((a) => (texts.has(a.id) ? [{ name: a.name, text: texts.get(a.id)! }] : []));

  const given = history.map((m) =>
    m.attachments?.some((a) => texts.has(a.id))
      ? {
          ...m,
          attachments: m.attachments.map((a): Attachment => {
            const text = texts.get(a.id);
            if (!text) return a;
            if (fits) return { ...a, text, more: undefined };
            return { ...a, text: a.text && a.text.length > BEGINNING ? `${a.text.slice(0, BEGINNING).trimEnd()} …` : a.text, more: undefined, searched: true };
          }),
        }
      : m,
  );
  if (!toSearch.length) return { history: given, toSearch, given: [], block: "" };

  const found = searchFiles(toSearch, question, 8);
  return {
    history: given,
    toSearch,
    given: placesOf(found),
    block: [
      "These attached files are too long to read out here:\n" + toSearch.map((f) => `- ${f.name} (${f.text.length.toLocaleString("en-US")} characters)`).join("\n"),
      "Look things up in them with search_documents, and read on with read_document. " +
        "Say which file, and which page or lines, an answer is from. If they do not say it, say so; never fill it in." +
        (all ? " This question is about all of it: read it through with read_document, part by part, before you answer." : ""),
      found.length ? `Passages that may be about the question:\n\n${formatPassages(found)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

// ── Pages to look at ────────────────────────────────────────────────────────

/** Each is a picture of some hundred kilobytes. */
export const MOST_PAGES = 4;
const LOOKS = /\b(charts?|graphs?|figures?|fig\.|diagrams?|plots?|pictures?|images?|photos?|drawings?|illustrations?|maps?|scans?|scanned|handwrit\w*|signatures?|stamps?|logos?|layouts?|looks? like|colou?rs?)\b/i;

const isPdf = (a: Attachment) => a.kind === "pdf" && !a.failed;

export const pdfsOf = (history: readonly ChatMessage[]): Attachment[] => [...new Map(history.flatMap((m) => (m.attachments ?? []).filter(isPdf)).map((a) => [a.name, a])).values()];

/**
 * The pages worth showing to a model that sees: those the question names, those
 * it is about when it is about something drawn, and those that have no words.
 */
export function pagesToShow(pdf: Attachment, question: string, text?: string): number[] {
  const last = pdf.pages ?? Infinity;
  const named = pagesNamed(question).filter((n) => n <= last);
  if (named.length) return named.slice(0, MOST_PAGES);
  const pages: number[] = [];
  if (LOOKS.test(question)) {
    const said = text ?? pdf.text;
    if (said) for (const p of searchFiles([{ name: pdf.name, text: said }], question, 12)) {
      const n = Number(/^page (\d+)$/.exec(p.where)?.[1]);
      if (n) pages.push(n);
    }
    // A short one is looked at from start to end.
    if (last <= MOST_PAGES) for (let n = 1; n <= last; n++) pages.push(n);
  }
  return [...new Set([...pages.slice(0, MOST_PAGES), ...(pdf.scans ?? [])])].slice(0, MOST_PAGES).sort((a, b) => a - b);
}
