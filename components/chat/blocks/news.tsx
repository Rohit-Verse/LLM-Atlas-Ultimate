"use client";

import * as React from "react";
import { AppLink as Link } from "@/components/nav/app-link";
import { Cover } from "@/components/charts/cover";
import type { StoryCard } from "@/lib/chat/blocks";
import { relativeTime } from "@/lib/news/format";
import { newsImageSrc } from "@/lib/news/image";

/** The stories an answer is about, each a way into the whole of it. */
export function NewsCards({ stories }: { stories: StoryCard[] }) {
  return (
    <ul className="my-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
      {stories.map((s) => (
        <li key={s.id}>
          <Link
            href={`/news/${encodeURIComponent(s.id)}`}
            className="group flex h-full flex-col overflow-hidden rounded-xl border border-border bg-surface transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Picture story={s} />
            <span className="flex flex-1 flex-col gap-1.5 px-3 pb-3 pt-2.5 text-sm">
              <span className="line-clamp-3 font-medium">{s.title}</span>
              <span className="mt-auto text-muted-foreground">
                {s.from}
                {s.at && `, ${relativeTime(s.at)}`}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const HEIGHT = 96;

function Picture({ story }: { story: StoryCard }) {
  const [broken, setBroken] = React.useState(false);
  if (!story.image || broken) return <Cover name={story.title} height={HEIGHT} />;
  return (
    // A proxied picture of any size: the optimiser would only add a step.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={newsImageSrc(story.image)} alt="" loading="lazy" onError={() => setBroken(true)} className="w-full bg-surface-2 object-cover" style={{ height: HEIGHT }} />
  );
}
