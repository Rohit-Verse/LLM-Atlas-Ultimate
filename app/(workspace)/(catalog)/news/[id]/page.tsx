import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StoryPage } from "@/components/news/story-page";
import { Root } from "@/components/page/root";
import { newsImageSrc } from "@/lib/news/image";
import { clusterSiblings, relatedArticles } from "@/lib/news/select";
import { getNewsSnapshot } from "@/lib/news/store";

export const dynamic = "force-dynamic";

async function findArticle(id: string) {
  const snapshot = await getNewsSnapshot();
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
  if (!article) return { title: "Story not found" };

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
  // gone, so a 404 is honest. The original link in the metadata still works.
  if (!article) notFound();

  const siblings = clusterSiblings(article, snapshot.clusters, snapshot.articles);
  const related = relatedArticles(article, snapshot.articles);

  return (
    <Root>
      <StoryPage key={article.id} story={article} siblings={siblings} related={related} />
    </Root>
  );
}
