"use client";

import * as React from "react";
import { Cover } from "@/components/charts/cover";
import { newsImageSrc } from "@/lib/news/image";
import type { NewsArticle } from "@/lib/news/types";
import { cn } from "@/lib/utils";

/**
 * A story's picture, or a landscape drawn from its headline.
 *
 * It is never hidden until it has loaded: a picture out of the cache is there
 * before anybody listens for it, and stayed invisible for ever.
 */
export function Picture({ story, first, className }: { story: Pick<NewsArticle, "title" | "image">; /** On screen at once, so not to be waited with. */ first?: boolean; className?: string }) {
  const src = story.image?.url && newsImageSrc(story.image.url);
  const [broken, setBroken] = React.useState<string | null>(null);
  const img = React.useRef<HTMLImageElement>(null);
  // On a page that came ready made it can have failed before anybody listened.
  React.useEffect(() => {
    if (src && img.current?.complete && img.current.naturalWidth === 0) setBroken(src);
  }, [src]);
  return (
    <span className={cn("block overflow-hidden rounded-xl border border-border bg-surface-2", className)}>
      {src && src !== broken ? (
        // From our own address, which only passes on pictures of stories in the list.
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} src={src} alt="" loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : "auto"} decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(src)} className="size-full object-cover" />
      ) : (
        <Cover name={story.title} className="!h-full" />
      )}
    </span>
  );
}
