import type { Metadata } from "next";
import { NoStory } from "@/components/news/no-story";
import { StoryPage } from "@/components/news/story-page";
import { Root } from "@/components/page/root";
import { notForLong } from "@/lib/built-ahead";
import { newsImageSrc } from "@/lib/news/image";
import { clusterSiblings, relatedArticles } from "@/lib/news/select";
import { getNewsSnapshot } from "@/lib/news/store";

/** Built when somebody first asks for one, and kept. */
export const generateStaticParams = () => [];

async function findArticle(id: string) {
  const snapshot = await getNewsSnapshot({ start: false });
  const article = snapshot.articles.find((a) => a.id === id);
  return { snapshot, article };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const { article } = await findArticle(id);
  if (!article) return { title: "Story not found", robots: { index: false } };

  return {
    title: article.title,
    description: article.summary || article.sourceName,
    openGraph: {
      title: article.title,
      description: article.summary,
      type: "article",
      publishedTime: article.publishedAt,
      // Through the proxy, so the card preview does not hotlink a publisher CDN.
      images: article.image ? [{ url: newsImageSrc(article.image.url) }] : undefined,
    },
    // The original is the canonical document. Atlas is an index of it, and
    // saying so is both correct and the right thing for the publisher.
    alternates: { canonical: article.url },
  };
}

export default async function NewsArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { snapshot, article } = await findArticle(id);

  // A story that has aged out of the two-week retention window is genuinely
  // gone. Shown and not thrown, as in the page of a model.
  // Another server may have it already, so that is not kept for long.
  if (!article) {
    await notForLong();
    return (
      <Root>
        <NoStory />
      </Root>
    );
  }

  const siblings = clusterSiblings(article, snapshot.clusters, snapshot.articles);
  const related = relatedArticles(article, snapshot.articles);

  return (
    <Root>
      <StoryPage key={article.id} story={article} siblings={siblings} related={related} />
    </Root>
  );
}
