"use client";

import * as React from "react";
import { AppLink } from "@/components/nav/app-link";
import { relativeTime } from "@/lib/news/format";
import { topicLabel } from "@/lib/news/topics";
import type { NewsArticle } from "@/lib/news/types";
import { cn } from "@/lib/utils";
import { Picture } from "./picture";

export const storyHref = (id: string) => `/news/${encodeURIComponent(id)}`;
const LINK = "rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

/** How long ago it came out. One that nobody dated says nothing. */
function When({ story }: { story: NewsArticle }) {
  if (story.undated) return null;
  return (
    <>
      , <time suppressHydrationWarning dateTime={story.publishedAt}>{relativeTime(story.publishedAt)}</time>
    </>
  );
}

export function From({ story }: { story: NewsArticle }) {
  return (
    <span className="text-sm text-muted-foreground">
      {story.sourceName}
      <When story={story} />
    </span>
  );
}

/** The one to read first. */
export function Lead({ story }: { story: NewsArticle }) {
  return (
    <AppLink href={storyHref(story.id)} data-story={story.id} className={cn(LINK, "group mb-8 grid items-center gap-x-6 gap-y-4 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
      <Picture story={story} first className="h-52 md:h-[18.75rem]" />
      <span className="block">
        <span className="block text-pretty font-display text-title group-hover:underline sm:text-[1.75rem] sm:leading-tight">{story.title}</span>
        <span className="mb-3 mt-2.5 line-clamp-4 text-body text-soft">{story.summary}</span>
        <From story={story} />
      </span>
    </AppLink>
  );
}

/** A few more with a picture. */
export function Cards({ stories }: { stories: NewsArticle[] }) {
  return (
    <ul className="mb-7 grid gap-5 sm:grid-cols-3">
      {stories.map((s) => (
        <li key={s.id}>
          <AppLink href={storyHref(s.id)} data-story={s.id} className={cn(LINK, "group block")}>
            <Picture story={s} first className="h-44 sm:h-36" />
            <span className="mt-2.5 line-clamp-3 font-medium group-hover:underline">{s.title}</span>
            <From story={s} />
          </AppLink>
        </li>
      ))}
    </ul>
  );
}

/** The rest, a line each. */
export function Rows({ stories, read }: { stories: NewsArticle[]; read?: ReadonlySet<string> }) {
  return (
    <ul className="border-t border-border">
      {stories.map((s) => (
        <li key={s.id} className="border-b border-border">
          <AppLink
            href={storyHref(s.id)}
            data-story={s.id}
            className="-mx-2.5 flex min-h-[3.75rem] items-center gap-5 rounded-lg px-2.5 py-2.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span className="min-w-0 flex-1">
              <span className={cn("line-clamp-2 font-medium sm:line-clamp-1", read?.has(s.id) && "text-muted-foreground")}>{s.title}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {s.sourceName}
                <When story={s} />
                {s.verification.distinctDomains > 1 && `, reported by ${s.verification.distinctDomains}`}
                {s.summary && `. ${s.summary}`}
              </span>
            </span>
            <span className="hidden shrink-0 text-sm text-muted-foreground md:block">{s.topics.slice(0, 2).map((t) => topicLabel(t)).join(", ")}</span>
          </AppLink>
        </li>
      ))}
    </ul>
  );
}
