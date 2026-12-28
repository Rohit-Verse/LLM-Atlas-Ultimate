"use client";

import * as React from "react";
import { ArrowLeft, Check, X } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { newsSurface } from "@/lib/agent/surface-summaries";
import { getModelById } from "@/lib/catalog";
import { compareHref, modelHref } from "@/lib/catalog/links";
import { textFile } from "@/lib/chat/carry";
import { absoluteTime, verificationPresentation } from "@/lib/news/format";
import { isNegativeSignal, signalLabel } from "@/lib/news/sync/verify";
import type { NewsArticle } from "@/lib/news/types";
import { useNewsStore } from "@/lib/store/news-store";
import { Picture } from "./picture";
import { Rows } from "./story-list";

/** One story: who says it, what it says, and where to read all of it. */
export function StoryPage({ story, siblings, related }: { story: NewsArticle; siblings: NewsArticle[]; related: NewsArticle[] }) {
  const { startNew } = useGo();
  const saved = useNewsStore((s) => s.saved.includes(story.id));
  const toggleSaved = useNewsStore((s) => s.toggleSaved);
  const markRead = useNewsStore((s) => s.markRead);
  React.useEffect(() => markRead(story.id), [markRead, story.id]);
  useSurfaceContext(newsSurface({ matched: 1, total: 1, topics: [], query: "", verifiedOnly: false, savedOnly: false, openTitle: story.title, openId: story.id }));

  const models = story.models.filter((id) => getModelById(id));
  const sure = verificationPresentation(story.verification.level, story.verification.distinctDomains);

  const when = !story.undated && absoluteTime(story.publishedAt);

  const ask = () =>
    startNew("chat", undefined, {
      files: [textFile(story.title, [`# ${story.title}`, [story.sourceName, when].filter(Boolean).join(", "), story.url, story.summary, ...siblings.map((s) => `Also reported by ${s.sourceName}: ${s.title}\n${s.url}`)].filter(Boolean).join("\n\n"))],
      draft: "What should I know about this story, and what does it change?",
    });

  return (
    <Page title="News" narrow>
      <AppLink href="/news" className="mb-3 inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All news
      </AppLink>
      <article>
        <h1 className="text-pretty font-display text-headline">{story.title}</h1>
        <p className="mb-5 mt-3 text-sm text-muted-foreground">
          {[story.sourceName, when, story.author && `by ${story.author}`, story.readMinutes && `${story.readMinutes} ${story.readMinutes === 1 ? "minute" : "minutes"} to read`].filter(Boolean).join(", ")}
        </p>
        <Picture story={story} first className="h-52 sm:h-[22.5rem]" />
        <p className="my-6 text-pretty text-lg leading-relaxed">{story.summary || "The publisher gave no summary. Open the source to read it."}</p>
        {story.abstract && (
          <div className="mb-6 border-l-2 border-border pl-4">
            <p className="text-soft">{story.abstract}</p>
            <p className="mt-1 text-xs text-muted-foreground">Written by a model from the text of the source. Check it there.</p>
          </div>
        )}
        {models.length > 0 && (
          <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Models in this story</span>
            {models.map((id) => (
              <AppLink key={id} href={modelHref(id)} className="rounded-full border border-border-strong px-3 py-1 text-soft transition-colors hover:bg-surface-2 hover:text-foreground">
                {getModelById(id)!.name}
              </AppLink>
            ))}
            {models.length > 1 && (
              <AppLink href={compareHref(models.slice(0, 4))} className="px-1 underline-offset-4 hover:underline">
                Compare them
              </AppLink>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" asChild>
            <a href={story.url} target="_blank" rel="noopener noreferrer">
              Read at {story.sourceName}
            </a>
          </Button>
          <Button onClick={ask}>Ask about this story</Button>
          <Button aria-pressed={saved} onClick={() => toggleSaved(story.id)}>
            {saved ? "Saved" : "Save"}
          </Button>
        </div>

        <details className="group mt-6 text-sm">
          <summary className="cursor-pointer rounded-lg py-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
            {story.verification.level === "corroborated" ? `Reported by ${sure.label}` : sure.label}. How Atlas knows
          </summary>
          <ul className="mt-2 grid gap-1.5 text-soft">
            {story.verification.signals.map((s) => (
              <li key={s} className="flex gap-2">
                {isNegativeSignal(s) ? <X className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Against" /> : <Check className="mt-0.5 size-4 shrink-0 text-chart-1" aria-label="For" />}
                {signalLabel(s, story)}
              </li>
            ))}
          </ul>
          <p className="mt-2 max-w-[65ch] text-muted-foreground">This is about who published it and where, not about whether it is right.</p>
        </details>
      </article>

      {siblings.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 text-lg font-semibold">Also reported by</h2>
          <ul className="border-t border-border">
            {siblings.map((s) => (
              <li key={s.id} className="border-b border-border">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="-mx-2.5 block rounded-lg px-2.5 py-2.5 transition-colors hover:bg-surface-2">
                  <span className="block font-medium">{s.sourceName}</span>
                  <span className="block truncate text-sm text-muted-foreground">{s.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {related.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 text-lg font-semibold">On the same subject</h2>
          <Rows stories={related} />
        </section>
      )}
    </Page>
  );
}
