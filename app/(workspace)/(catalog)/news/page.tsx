import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NewsClient } from "@/components/news/news-client";
import { Root } from "@/components/page/root";
import { getNewsSnapshot, toWireNews } from "@/lib/news/store";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { parseNewsSearchParams } from "@/lib/news/select";

/**
 * Articles embedded in the RSC payload. The rest are paged in by `NewsClient`
 * immediately after mount from `/api/v1/news?offset=`.
 *
 * Not a performance nicety: the corpus reached 238 articles in testing and the
 * untruncated document was 2.2 MB, which is enough to exhaust a dev server's
 * heap on repeat renders. See `toWireNews` in `lib/news/snapshot.ts`.
 */
const PAGE_ARTICLE_LIMIT = 60;

export const metadata: Metadata = {
  title: "News",
  description: "What changed in AI: new models, prices, research and tools, each story checked against who published it.",
};

// The corpus is a runtime snapshot that changes hourly, so this page can never
// be prerendered.
export const dynamic = "force-dynamic";

/**
 * Both snapshots are fetched in parallel and handed down as props.
 *
 * The news corpus arrives as a server prop rather than a client fetch, so the
 * first paint is the real feed — no spinner, no layout shift, and no request
 * from the browser at all on the initial load. The model catalog is installed
 * a level up, by the workspace layout, so this route only reads the one field
 * of it the feed actually draws — the diff — rather than re-serializing all
 * ~400 models into this page's payload as well.
 *
 * Reading `getNewsSnapshot()` here is also what drives the zero-configuration
 * sync: if the corpus is older than the interval it schedules a refresh behind
 * this response and serves the current one immediately. The client then keeps
 * itself current from there — see `use-news-auto-sync.ts`. There is no manual
 * sync control anywhere in this feature, by design.
 */
export default async function NewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [news, catalog, params] = await Promise.all([
    getNewsSnapshot(),
    getCatalogSnapshot(),
    searchParams,
  ]);

  const { articleId, ...initial } = parseNewsSearchParams(params);
  // How notifications and older links name a story.
  if (articleId) redirect(`/news/${encodeURIComponent(articleId)}`);

  return (
    <Root>
      <NewsClient snapshot={toWireNews(news, { limit: PAGE_ARTICLE_LIMIT })} totalArticles={news.articles.length} catalogDiff={catalog.diff} initial={initial} />
    </Root>
  );
}
