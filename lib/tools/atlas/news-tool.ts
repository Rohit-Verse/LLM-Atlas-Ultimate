import { z } from "zod";
import { storyOf, type AnswerCard } from "@/lib/chat/blocks";
import { relativeTime } from "@/lib/news/format";
import { DEFAULT_FILTERS, clusterSiblings, selectArticles } from "@/lib/news/select";
import type { NewsArticle, NewsCluster, NewsTopic } from "@/lib/news/types";
import { NEWS_TOPICS } from "@/lib/news/topics";

/**
 * Atlas News, as a tool.
 *
 * Built on `selectArticles` rather than a fresh filter: the News page's topic
 * semantics (OR within topics, AND across filter kinds), its cluster collapsing
 * and its ranking are all decisions that took a while to get right, and an agent
 * answering from a second implementation would quietly disagree with the page
 * the user can open in the next tab.
 *
 * The corpus is injected. `/news` receives it as a server prop and chat does
 * not hold it, so a module that fetched it here would break the offline
 * guarantee for every other Atlas tool in the same registry. Absent corpus is a
 * plain, honest answer rather than an empty result set.
 */

export const newsToolSchema = z.object({
  command: z
    .enum(["search", "story"])
    .describe(
      "search: recent AI news matching a query or topic. story: every publisher that reported one story.",
    ),
  search_query: z.string().max(200).optional().describe("What the story is about, in one to three words. Leave it out for the latest news in general."),
  topic: z
    .string()
    .max(40)
    .optional()
    .describe(`One of: ${NEWS_TOPICS.map((t) => t.id).join(", ")}.`),
  article_id: z.string().max(120).optional().describe("For `story`."),
  verified_only: z
    .boolean()
    .default(false)
    .describe("Only stories corroborated across publishers or announced first-party."),
  max_results: z.number().int().min(1).max(12).default(6),
});

export type NewsToolInput = z.output<typeof newsToolSchema>;

export interface NewsCorpus {
  articles: readonly NewsArticle[];
  clusters: readonly NewsCluster[];
}

export interface NewsToolResult {
  content: string;
  /** Real, external URLs - these are citations the user can check. */
  sources?: { title: string; url: string; snippet: string }[];
  isError?: boolean;
  card?: AnswerCard;
}

const NO_CORPUS =
  "Atlas News cannot be reached right now. Look it up with web_search if you have it. Otherwise say that the news cannot be checked at the moment, rather than answering from memory: what you recall about recent releases may be out of date.";

/** Words that say "news", or when. They are in the question, not in the story. */
const NOT_THE_SUBJECT = new Set(
  (
    "a an the in on of and or for about with to from is are was were what what's whats which who any anything something there happened happening going " +
    "ai a.i. artificial intelligence industry world tech technology new news newest latest recent recently current currently top big biggest important main major key " +
    "today yesterday now this last past week weeks weekly month months monthly year years day days " +
    "january february march april may june july august september october november december " +
    "story stories headline headlines update updates development developments announcement announcements announced release releases released launch launches launched"
  ).split(" "),
);

/** What a query is about, or nothing when it only asks for the news. */
export function subjectOf(query: string | undefined): string[] {
  const words = (query ?? "").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'+-]*/gu) ?? [];
  return [...new Set(words.map((w) => w.replace(/[.']+$/, "")).filter((w) => w && !NOT_THE_SUBJECT.has(w) && !/^(19|20)\d\d$/.test(w)))];
}

type Cite = (source: { title: string; url: string; snippet: string }) => number;

export function runNewsTool(
  input: NewsToolInput,
  corpus: NewsCorpus | null,
  now = Date.now(),
  cite?: Cite,
): NewsToolResult {
  if (!corpus || corpus.articles.length === 0) return { content: NO_CORPUS, isError: true };

  if (input.command === "story") return story(input, corpus, now, cite);
  return search(input, corpus, now, cite);
}

function search(input: NewsToolInput, corpus: NewsCorpus, now: number, cite?: Cite): NewsToolResult {
  const topic = validTopic(input.topic);
  if (input.topic && !topic) {
    return {
      content: `"${input.topic}" is not an Atlas News topic. Valid topics: ${NEWS_TOPICS.map((t) => t.id).join(", ")}.`,
      isError: true,
    };
  }

  const find = (query: string) =>
    selectArticles({
      articles: corpus.articles,
      clusters: corpus.clusters,
      filters: { ...DEFAULT_FILTERS, query, topics: topic ? [topic] : [], verifiedOnly: input.verified_only },
      now,
    }).articles;

  const words = subjectOf(input.search_query);
  let found = find(words.join(" "));
  let lead = "";
  if (!found.length && words.length > 1) {
    // No story has all the words. The ones with most of them, best first.
    const hits = new Map<NewsArticle, number>();
    for (const w of words) for (const a of find(w)) hits.set(a, (hits.get(a) ?? 0) + 1);
    const most = Math.max(0, ...hits.values());
    found = [...hits].filter(([, n]) => n === most).map(([a]) => a);
    if (found.length) lead = "No story has all of these words. The closest:\n";
  }

  const top = found.slice(0, input.max_results);
  if (top.length === 0) {
    return {
      content: "Nothing in Atlas News matches that. Look it up with web_search if you have it. Otherwise say that nothing recent was found, and do not substitute a recollection.",
    };
  }

  return {
    content: lead + top.map((a) => line(a, now, cite)).join("\n"),
    sources: top.map(toSource),
    card: { kind: "news", stories: top.slice(0, 3).map(storyOf) },
  };
}

function story(input: NewsToolInput, corpus: NewsCorpus, now: number, cite?: Cite): NewsToolResult {
  const id = input.article_id?.trim();
  const lead = id ? corpus.articles.find((a) => a.id === id) : undefined;
  if (!lead) {
    return {
      content: id
        ? `No article with id "${id}". Use \`search\` first and pass an id from its results.`
        : "`story` needs an article_id.",
      isError: true,
    };
  }

  const siblings = clusterSiblings(lead, corpus.clusters, corpus.articles);
  const all = [lead, ...siblings.filter((s) => s.id !== lead.id)];
  const lines = [
    `${lead.title}`,
    // Provenance is the claim being made, so it leads rather than trails: Atlas
    // can say who reported something and cannot say whether it is true.
    `Reported by ${new Set(all.map((a) => a.host)).size} publisher(s) - ${lead.verification.level}.`,
    "",
    ...all.map((a) => line(a, now, cite)),
  ];
  return { content: lines.join("\n"), sources: all.map(toSource) };
}

function line(a: NewsArticle, now: number, cite?: Cite): string {
  const models = a.models.length ? ` - about: ${a.models.join(", ")}` : "";
  const n = cite ? `[${cite(toSource(a))}] ` : "";
  return `- ${n}${a.title} (${a.host}, ${a.undated ? "date unknown" : relativeTime(a.publishedAt, now)}, ${a.verification.level}; id ${a.id})${models}\n  ${a.summary}`;
}

function toSource(a: NewsArticle) {
  return { title: a.title, url: a.url, snippet: a.summary };
}

function validTopic(raw?: string): NewsTopic | undefined {
  if (!raw) return undefined;
  const found = NEWS_TOPICS.find((t) => t.id === raw);
  return found?.id;
}
