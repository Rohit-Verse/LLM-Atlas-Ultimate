import type { Metadata } from "next";
import { NewsClientFromAddress } from "@/components/news/news-client";
import { Root } from "@/components/page/root";
import { notForLong } from "@/lib/built-ahead";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { getNewsSnapshot, toWireNews } from "@/lib/news/store";

/**
 * How many stories are in the page. The rest come from `/api/v1/news` as soon as
 * it is open, and with them whatever is newer than the page. All of them would
 * make a document of 2 MB.
 */
const PAGE_ARTICLE_LIMIT = 40;

export const metadata: Metadata = {
  title: "News",
  description: "What changed in AI: new models, prices, research and tools, each story checked against who published it.",
};

export const revalidate = 300;

/**
 * Built ahead like every page of this group, with the stories of that moment.
 * The open page asks `/api/v1/news` for the rest, and that is what starts the
 * next round through the sources once the stories are old: a page
 * that is built ahead starts nothing. There is no button for it, by
 * design. The conditions in the
 * address are read by the browser. A link of the old kind to one story
 * (`/news?a=…`) is sent on in `next.config.mjs`.
 */
export default async function NewsPage() {
  const [news, catalog] = await Promise.all([getNewsSnapshot({ start: false }), getCatalogSnapshot({ start: false })]);
  if (news.origin === "baseline") await notForLong();
  return (
    <Root>
      <NewsClientFromAddress snapshot={toWireNews(news, { limit: PAGE_ARTICLE_LIMIT })} totalArticles={news.articles.length} catalogDiff={catalog.diff} />
    </Root>
  );
}
