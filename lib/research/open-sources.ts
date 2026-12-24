/**
 * A search that needs no account, from services that publish an interface for
 * programs: Wikipedia, Hacker News, Stack Overflow and OpenAlex (papers).
 *
 * It stands in when the general search does not answer. It is not the whole
 * web, and says so: what it finds is real and has an address to cite, and the
 * rest is better called unchecked than made up. Which services are asked, and
 * whose results come first, depends on the question.
 */
import type { WebSource } from "@/lib/chat/types";
import { decodeHtml, dedupeSources } from "./providers";

export interface OpenSource {
  label: string;
  url: (words: string[], count: number, now: number) => string;
  parse: (body: unknown, words: string[]) => WebSource[];
}

const FILLER = new Set(
  "a an and are as at be been by can could did do does for from had has have how i in into is it its me my of on or our should so some tell than that the their them then there these they this those to us was we were what when where which who why will with would you your about find give show please explain latest newest recent recently current currently today yesterday now news week month year search look up vs versus between difference compare best paper papers study studies article articles use using release releases released launch launched announce announced announcement".split(
    " ",
  ),
);

/** The words that carry the question. These services want all of them to be there, so a whole sentence finds nothing. */
export function keywords(query: string, most = 5): string[] {
  const words = query.normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*/gu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase().replace(/[.-]+$/, "");
    if (!key || FILLER.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(w.replace(/[.-]+$/, ""));
  }
  return out.slice(0, most);
}

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => typeof r === "object" && r !== null) : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const day = (ms: number): string => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : "");
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const wikipedia: OpenSource = {
  label: "Wikipedia",
  url: (words, count) =>
    `https://en.wikipedia.org/w/api.php?${new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: words.join(" "),
      gsrlimit: String(count),
      prop: "extracts|info",
      exintro: "1",
      explaintext: "1",
      exchars: "600",
      exlimit: "max",
      inprop: "url",
      format: "json",
      formatversion: "2",
    })}`,
  parse: (body, words) => {
    const asked = new Set(words.map((w) => w.toLowerCase()));
    /** An article about the very thing comes before one that only mentions it. */
    const place = (p: Row) => ((str(p.title).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [""]).every((w) => asked.has(w)) ? 0 : 100) + Number(p.index ?? 99);
    return rows((body as { query?: { pages?: unknown } } | null)?.query?.pages)
      .sort((a, b) => place(a) - place(b))
      .map((p) => ({ title: `${str(p.title)} (Wikipedia)`, url: str(p.fullurl), snippet: cut(str(p.extract).replace(/\s+/g, " "), 600) }))
      .filter((s) => s.snippet);
  },
};

/** How far back "latest" goes. */
const RECENT_DAYS = 120;

const hackerNews = (fresh: boolean): OpenSource => ({
  label: "Hacker News",
  url: (words, count, now) =>
    `https://hn.algolia.com/api/v1/search?${new URLSearchParams({
      query: words.join(" "),
      // Without this, one word that is not in the title finds nothing at all.
      optionalWords: words.join(","),
      tags: "story",
      restrictSearchableAttributes: "title,url",
      hitsPerPage: String(count),
      numericFilters: fresh ? `created_at_i>${Math.floor(now / 1000) - RECENT_DAYS * 86_400},points>20` : "points>4",
    })}`,
  parse: (body, words) =>
    rows((body as { hits?: unknown } | null)?.hits)
      .filter((h) => {
        const about = `${str(h.title)} ${str(h.url)}`.toLowerCase();
        return words.filter((w) => about.includes(w.toLowerCase())).length >= Math.min(2, words.length);
      })
      .map((h) => {
        const when = day(Number(h.created_at_i) * 1000);
        const text = decodeHtml(str(h.story_text));
        return {
          title: str(h.title),
          url: str(h.url) || `https://news.ycombinator.com/item?id=${str(h.objectID)}`,
          snippet: `${text ? `${cut(text, 400)} ` : ""}Shared on Hacker News${when ? ` on ${when}` : ""} (${Number(h.points) || 0} points).`,
        };
      }),
});

const stackOverflow: OpenSource = {
  label: "Stack Overflow",
  url: (words, count) =>
    `https://api.stackexchange.com/2.3/search/excerpts?${new URLSearchParams({ order: "desc", sort: "relevance", q: words.join(" "), site: "stackoverflow", pagesize: String(count) })}`,
  parse: (body) =>
    rows((body as { items?: unknown } | null)?.items).map((q) => ({
      title: `${decodeHtml(str(q.title))} (Stack Overflow)`,
      url: `https://stackoverflow.com/q/${Number(q.question_id) || ""}`,
      snippet: cut(decodeHtml(str(q.excerpt)), 500),
    })),
};

/** An abstract comes as the places of each word in it. */
function abstractOf(index: unknown): string {
  if (!index || typeof index !== "object") return "";
  const words: string[] = [];
  for (const [word, places] of Object.entries(index)) if (Array.isArray(places)) for (const p of places) if (typeof p === "number" && p < 200) words[p] = word;
  return words.filter(Boolean).join(" ");
}

const papers: OpenSource = {
  label: "OpenAlex",
  url: (words, count) =>
    `https://api.openalex.org/works?${new URLSearchParams({
      search: words.join(" "),
      "per-page": String(count),
      select: "id,display_name,doi,publication_year,cited_by_count,abstract_inverted_index",
    })}`,
  parse: (body) =>
    rows((body as { results?: unknown } | null)?.results).map((w) => ({
      title: str(w.display_name),
      url: str(w.doi) || str(w.id),
      snippet: cut(`Paper from ${Number(w.publication_year) || "an unknown year"}, cited ${Number(w.cited_by_count) || 0} times. ${abstractOf(w.abstract_inverted_index)}`.trim(), 600),
    })),
};

const FRESH = /\b(latest|newest|recent(ly)?|news|today|yesterday|this (week|month|year)|announced|released?|launch(ed)?|202[5-9])\b/i;
const CODE =
  /\b(error|exception|traceback|undefined|typescript|javascript|python|rust|golang|java|kotlin|swift|react|vue|svelte|next\.?js|node\.?js|css|html|sql|postgres|regex|npm|pip|git|docker|webpack|vite|compile|function|async|api)\b|[a-z]+\(\)|=>/i;
const RESEARCH = /\b(papers?|arxiv|stud(y|ies)|research|benchmark|survey|theorem|algorithm|neural|transformers?|attention|language models?|LLMs?|dataset)\b/i;

/** Whom to ask, the likeliest first. */
export function openSourcesFor(query: string): OpenSource[] {
  const fresh = FRESH.test(query);
  const first = [CODE.test(query) && stackOverflow, RESEARCH.test(query) && !fresh && papers].filter((s): s is OpenSource => !!s);
  return fresh ? [hackerNews(true), ...first, wikipedia] : [...first, wikipedia, hackerNews(false)];
}

/** One from each in turn, so that the first few are not all from the same place. */
export function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

const TIMEOUT_MS = 4_500;

/** Ask them all at once. One that does not answer is left out. */
export async function askOpenSources(query: string, count: number, fetcher: typeof fetch = fetch, now = Date.now()): Promise<{ sources: WebSource[]; from: string[] }> {
  const words = keywords(query);
  if (!words.length) return { sources: [], from: [] };
  const asked = openSourcesFor(query);
  const found = await Promise.all(
    asked.map(async (s) => {
      try {
        const res = await fetcher(s.url(words, Math.max(3, count), now), {
          headers: { "User-Agent": "web-search/1.0", Accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          cache: "no-store",
        });
        if (!res.ok) return [];
        return s.parse(await res.json(), words).filter((r) => r.title && /^https?:\/\//.test(r.url));
      } catch {
        return [];
      }
    }),
  );
  const sources = dedupeSources(interleave(found)).slice(0, count);
  return { sources, from: asked.filter((_, i) => found[i].some((r) => sources.includes(r))).map((s) => s.label) };
}
