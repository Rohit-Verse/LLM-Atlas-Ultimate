"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { modelHref } from "@/lib/catalog/links";
import { navigateTo } from "@/lib/nav/document-routes";
import { groundSoon, peaksOf, type ReliefModel } from "@/lib/relief/ground";
import { createScene, type Scene } from "@/lib/relief/scene";
import type { ReliefView } from "@/lib/relief/stage";
import { cn } from "@/lib/utils";

/**
 * The landscape of models, as large as what it is put in. It lies behind the
 * words: whatever is marked `data-keep` in the same window stays free of names.
 */
export function Land({
  models,
  view,
  shown = null,
  hot = null,
  about = null,
  onHot,
  onPick,
  onWorks,
  resting,
  className,
}: {
  models: readonly ReliefModel[];
  view: ReliefView;
  /** Whose peaks stand; the others sink into the sea. Null is all. */
  shown?: ReadonlySet<string> | null;
  hot?: string | null;
  /** Whose peak is looked at, in the view `peak`. */
  about?: string | null;
  onHot?: (id: string | null) => void;
  /** Leads to the model's page when it is left out. */
  onPick?: (id: string) => void;
  /** Whether this machine can draw it. */
  onWorks?: (works: boolean) => void;
  /** Out of sight. */
  resting?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const day = resolvedTheme === "light";
  const box = React.useRef<HTMLDivElement>(null);
  const names = React.useRef<HTMLDivElement>(null);
  const scene = React.useRef<Scene | null>(null);
  const [ready, setReady] = React.useState(false);
  const [again, setAgain] = React.useState(0);
  const now = React.useRef({ view, about, day, shown, hot, resting, onHot, onPick, onWorks, router });
  now.current = { view, about, day, shown, hot, resting, onHot, onPick, onWorks, router };

  React.useEffect(() => {
    let gone = false;
    // Made here and not by React: once let go, a canvas can never draw again.
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 size-full";
    const peaks = peaksOf(models);
    void groundSoon(peaks).then((ground) => {
      if (gone) return;
      box.current!.append(canvas);
      const at = now.current;
      const made = createScene(canvas, {
        peaks,
        ground,
        names: names.current!,
        view: at.view,
        about: at.about,
        day: at.day,
        href: modelHref,
        onPick: (id) => (now.current.onPick ? now.current.onPick(id) : navigateTo(modelHref(id), now.current.router.push)),
        onHot: (id) => now.current.onHot?.(id),
        keep: () => [...document.querySelectorAll("[data-keep]")].map((e) => e.getBoundingClientRect()),
        room: () => {
          const room = document.querySelector("[data-room]");
          const r = room?.getBoundingClientRect();
          // Drawn inside its room, the land ends there: nothing newer may stand behind the line at the foot.
          const foot = room?.contains(canvas) && room.querySelector("p[aria-live]")?.getBoundingClientRect().top;
          return r && foot ? new DOMRect(r.left, r.top + 6, r.width, foot - r.top - 6) : r;
        },
        // Once more; a browser that takes it away twice wants to be left alone.
        onLost: () => (again ? now.current.onWorks?.(false) : setAgain(1)),
      });
      at.onWorks?.(!!made);
      scene.current = made;
      made?.show(at.shown);
      made?.hot(at.hot);
      made?.rest(!!at.resting);
      setReady(!!made);
    });
    return () => {
      gone = true;
      scene.current?.stop();
      scene.current = null;
      canvas.remove();
    };
  }, [models, again]);

  React.useEffect(() => scene.current?.to(view, about), [view, about]);
  React.useEffect(() => scene.current?.day(day), [day]);
  React.useEffect(() => scene.current?.show(shown), [shown]);
  // After the view, which may bring another peak.
  React.useEffect(() => scene.current?.hot(hot), [hot, view, about]);
  React.useEffect(() => scene.current?.rest(!!resting), [resting]);

  return (
    <div className={cn("absolute inset-0 transition-opacity duration-500", (!ready || resting) && "opacity-0", className)}>
      <div ref={box} aria-hidden className="absolute inset-0" />
      {/* Only on the home page are they a way on; elsewhere the page itself says all of it. */}
      <div ref={names} aria-hidden={view !== "home"} className={cn("pointer-events-none absolute inset-0 overflow-hidden", resting && "invisible")} />
    </div>
  );
}
