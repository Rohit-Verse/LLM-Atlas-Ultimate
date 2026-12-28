"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { MenuLink } from "@/components/nav/app-link";
import { Picture } from "@/components/news/picture";
import { Button } from "@/components/ui/button";
import type { HomeStory } from "@/lib/home/data";
import { navigateTo } from "@/lib/nav/document-routes";
import { cn } from "@/lib/utils";
import { leaveQuestion } from "@/lib/workbench/surfaces";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
/** So far has a pointer moved before it is a drag and no longer a press. */
const DRAG = 6;

/** Where a card stands that is `d` behind the front one. One that was passed goes off to the left. */
function standing(d: number): React.CSSProperties {
  return {
    transform:
      d < 0
        ? `translate3d(calc(var(--start) + ${d * 62}cqw), 0, ${d * 60}px) rotateY(${Math.min(40, -d * 26)}deg)`
        : `translate3d(calc(var(--start) + ${d} * var(--apart)), ${-d * 10}px, ${-d * 190}px) rotateY(${-Math.min(d * 7, 18)}deg)`,
    opacity: d < -1.2 || d > 3.5 ? 0 : 1,
    zIndex: 20 - Math.round(Math.abs(d)),
  };
}

/** Today's stories, one behind the other, to drag through. */
export function Stories({ stories }: { stories: readonly HomeStory[] }) {
  const router = useRouter();
  const [at, setAt] = React.useState(0);
  /** How far the front card is being pulled, in cards. */
  const [pull, setPull] = React.useState<number | null>(null);
  const press = React.useRef<{ x: number; by: number; dragged: boolean } | null>(null);
  const last = stories.length - 1;
  const go = (n: number) => setAt(Math.min(last, Math.max(0, n)));

  const ask = () => {
    const s = stories[at];
    leaveQuestion("chat", `Explain this news story simply, and why it matters: "${s.title}" (${s.sourceName}, ${when(s.publishedAt)})`);
    navigateTo("/chat", router.push);
  };

  const release = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (p.dragged && e.type === "pointerup") go(p.by < -60 ? at + 1 : p.by > 60 ? at - 1 : at);
    setPull(null);
    // The click that follows still has to know.
    setTimeout(() => (press.current = null));
  };

  return (
    <div>
      <div
        role="group"
        aria-label="Stories. The left and right arrow keys go through them."
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") go(at + 1);
          else if (e.key === "ArrowLeft") go(at - 1);
          else if (e.key === "Home") go(0);
          else if (e.key === "End") go(last);
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (e.button === 0) press.current = { x: e.clientX, by: 0, dragged: false };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p) return;
          if (!e.buttons) return void (press.current = null);
          p.by = e.clientX - p.x;
          if (!p.dragged && Math.abs(p.by) > DRAG) {
            p.dragged = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          if (p.dragged) setPull(Math.min(1, Math.max(-1, p.by / 420)));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onClickCapture={(e) => {
          if (!press.current?.dragged) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className="relative -mx-4 h-[21rem] cursor-grab touch-pan-y select-none overflow-hidden rounded-3xl [--apart:46px] [--start:-10px] [container-type:inline-size] [perspective-origin:50%_40%] [perspective:1500px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:cursor-grabbing sm:mx-0 sm:h-[30rem] sm:[--apart:min(240px,17cqw)] sm:[--start:max(-15cqw,calc(min(18.5rem,41cqw)-50cqw))]"
      >
        {stories.map((s, i) => {
          const d = i - at + (pull ?? 0);
          const front = i === at;
          return (
            <article
              key={s.id}
              aria-hidden={!front}
              onClick={front ? undefined : () => go(i)}
              style={standing(d)}
              className={cn("absolute left-1/2 top-6 -ml-[min(18.5rem,41cqw)] w-[min(37rem,82cqw)] overflow-hidden rounded-3xl bg-surface", pull === null && "transition-[transform,opacity] duration-500 ease-atlas")}
            >
              <Picture story={s} className="pointer-events-none aspect-[16/8.6] rounded-none border-0" />
              <div className="px-5 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
                <h3 className="line-clamp-2 min-h-[2.6em] text-pretty text-lg font-semibold leading-[1.3] tracking-[-0.01em] sm:text-xl sm:leading-[1.3]">
                  {front ? (
                    <MenuLink href={`/news/${encodeURIComponent(s.id)}`} draggable={false} className="after:absolute after:inset-0 after:z-[1] hover:underline hover:underline-offset-4 focus-visible:underline focus-visible:outline-none">
                      {s.title}
                    </MenuLink>
                  ) : (
                    s.title
                  )}
                </h3>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {s.sourceName}, {when(s.publishedAt)}
                </p>
              </div>
              {/* What stands further back is in the dark. */}
              <span aria-hidden className="pointer-events-none absolute inset-0 bg-background transition-opacity duration-500" style={{ opacity: d > 0 ? Math.min(0.72, d * 0.22) : Math.min(0.6, -d * 0.4) }} />
            </article>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">{`Story ${at + 1} of ${stories.length}: ${stories[at].title}`}</p>
      <div className="mt-5 flex items-center justify-center gap-3">
        <Button size="icon" className="size-11 rounded-full" aria-label="Previous story" disabled={at === 0} onClick={() => go(at - 1)}>
          <ChevronLeft />
        </Button>
        <Button size="lg" className="h-11" onClick={ask}>
          Explain this story
        </Button>
        <Button size="icon" className="size-11 rounded-full" aria-label="Next story" disabled={at === last} onClick={() => go(at + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
