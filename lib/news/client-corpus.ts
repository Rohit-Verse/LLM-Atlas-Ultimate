"use client";

import type { NewsCorpus } from "@/lib/tools/atlas";
import type { NewsArticle, NewsCluster } from "./types";

/**
 * The news, in the browser: for `atlas_news` and the line on Chat's start screen.
 *
 * Loaded the first time somebody asks, and shared by everybody after that. The
 * tool used to get only what had arrived by then, so a question put a moment
 * after the page opened was told that there is no news.
 */

let corpus: NewsCorpus | null = null;
let inflight: Promise<NewsCorpus | null> | null = null;

/** How many articles to hold. The tool answers at most 12 at a time. */
export const CORPUS_LIMIT = 200;
/** A tool call waits for this, so it has an end. */
const PATIENCE_MS = 12_000;

/** Never rejects: `null` means the news cannot be reached, and asking again tries again. */
export function loadNews(): Promise<NewsCorpus | null> {
  if (corpus) return Promise.resolve(corpus);
  inflight ??= (async () => {
    try {
      const res = await fetch(`/api/v1/news?limit=${CORPUS_LIMIT}`, { signal: AbortSignal.timeout(PATIENCE_MS) });
      if (!res.ok) return null;
      const body = (await res.json()) as { articles?: NewsArticle[]; clusters?: NewsCluster[] };
      if (!Array.isArray(body.articles)) return null;
      corpus = { articles: body.articles, clusters: body.clusters ?? [] };
      return corpus;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** For tests. */
export function forgetNews(): void {
  corpus = null;
  inflight = null;
}
