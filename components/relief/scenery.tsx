"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import type { Ground, Peak } from "@/lib/relief/ground";
import type { Scenery as Land, Shot } from "@/lib/relief/scenery";
import type { V3 } from "@/lib/relief/surface";
import { cn } from "@/lib/utils";

/**
 * A piece of land in a part of a page, as large as what it is put in. It is
 * made when the page comes near it and let go when that is far away again, so
 * that a page with several holds no more than one or two at a time.
 */
export function Scenery({
  peaks,
  shot,
  sun,
  land,
  onFrame,
  onWorks,
  className,
}: {
  /** The same list for as long as the land is the same. */
  peaks: readonly Peak[];
  /** From where it is first seen. */
  shot: () => Shot;
  sun?: V3;
  /** To fly over it with. Null while there is none. */
  land: React.MutableRefObject<Land | null>;
  onFrame: (land: Land, step: number) => boolean | void;
  /** Whether this machine can draw it. */
  onWorks: (works: boolean) => void;
  className?: string;
}) {
  const { resolvedTheme } = useTheme();
  const day = resolvedTheme === "light";
  const box = React.useRef<HTMLDivElement>(null);
  const ground = React.useRef<{ of: readonly Peak[]; is: Ground } | null>(null);
  const seen = React.useRef(false);
  const [near, setNear] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  const [again, setAgain] = React.useState(0);
  const at = React.useRef({ day, shot, sun, onFrame, onWorks });
  at.current = { day, shot, sun, onFrame, onWorks };

  React.useEffect(() => {
    const watched = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "70% 0px" });
    watched.observe(box.current!);
    return () => watched.disconnect();
  }, []);

  React.useEffect(() => {
    if (!near) return;
    let gone = false;
    let canvas: HTMLCanvasElement | null = null;
    void (async () => {
      const [{ groundSoon }, { createScenery }] = await Promise.all([import("@/lib/relief/ground"), import("@/lib/relief/scenery")]);
      if (gone) return;
      if (ground.current?.of !== peaks) ground.current = { of: peaks, is: await groundSoon(peaks) };
      if (gone) return;
      // Made here and not by React: once let go, a canvas can never draw again.
      canvas = document.createElement("canvas");
      canvas.className = "absolute inset-0 size-full";
      box.current!.append(canvas);
      const made = createScenery(canvas, {
        ground: ground.current.is,
        shot: at.current.shot(),
        day: at.current.day,
        sun: at.current.sun,
        risen: seen.current,
        onFrame: (l, step) => {
          seen.current = true;
          return at.current.onFrame(l, step);
        },
        // Once more; a browser that takes it away twice wants to be left alone.
        onLost: () => (again ? at.current.onWorks(false) : setAgain(1)),
      });
      land.current = made;
      if (!made) return at.current.onWorks(false);
      setReady(true);
    })();
    return () => {
      gone = true;
      land.current?.stop();
      land.current = null;
      canvas?.remove();
      setReady(false);
    };
  }, [near, again, peaks, land]);

  React.useEffect(() => land.current?.day(day), [day, land]);

  return <div ref={box} aria-hidden className={cn("absolute inset-0 transition-opacity duration-500", !ready && "opacity-0", className)} />;
}
