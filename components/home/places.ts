import type { Scenery } from "@/lib/relief/scenery";
import { cn } from "@/lib/utils";

/** Points with a name on a land, and the paths between them. They move with every picture, so not through React. */

export const PLACE = "group pointer-events-none absolute left-0 top-0 size-0 opacity-0 transition-opacity duration-75 data-[on]:pointer-events-auto data-[on]:delay-75 data-[on]:duration-300 data-[hot]:z-[3] data-[on]:opacity-100";
export const DOT = "absolute -left-1.5 -top-1.5 size-3 rounded-full bg-foreground shadow-[0_0_0_4px_rgb(var(--background)/.55)] transition-[background-color,scale] after:absolute after:-inset-4 group-data-[hot]:scale-[1.35] group-data-[hot]:bg-action";
const NAME = "absolute left-0 -translate-x-1/2 whitespace-nowrap bg-background/80 transition-[opacity,background-color,color] group-data-[hot]:bg-action group-data-[hot]:text-action-foreground";
export const PEAK_NAME = cn(NAME, "bottom-[1.125rem] rounded-xl px-3.5 text-xl font-semibold leading-9");
/** Shown for the one that is chosen or pointed at. */
export const STOP_NAME = cn(NAME, "bottom-3.5 rounded-lg px-2.5 text-sm font-medium leading-7 opacity-0 group-hover:opacity-100 group-data-[hot]:opacity-100");
export const SMALL_NAME = cn(NAME, "bottom-3.5 rounded-lg px-2 text-[0.8125rem] font-medium leading-6");

/** What each one was last told. Only a change is written: every write has the browser work out the look of the page again. */
const told = new WeakMap<HTMLElement, { at: string; on: boolean; hot: boolean }>();

export function put(el: HTMLElement | null | undefined, at: { x: number; y: number }, on: boolean, hot = false): void {
  if (!el) return;
  let was = told.get(el);
  if (!was) told.set(el, (was = { at: "", on: false, hot: false }));
  if (on || was.on) {
    const to = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`;
    if (to !== was.at) el.style.transform = was.at = to;
  }
  if (on !== was.on) el.toggleAttribute("data-on", (was.on = on));
  if (hot !== was.hot) el.toggleAttribute("data-hot", (was.hot = hot));
}

/** The colour of the text, looked up now and then: asking for it makes the browser finish all its styling first. */
const inks = new WeakMap<HTMLElement, { is: string; at: number }>();
function inkOf(el: HTMLElement): string {
  const now = performance.now();
  let ink = inks.get(el);
  if (!ink || now - ink.at > 400) inks.set(el, (ink = { is: getComputedStyle(el).color, at: now }));
  return ink.is;
}

/** An empty sheet exactly over the land, in the colour of its text. */
export function sheet(canvas: HTMLCanvasElement | null, land: Scenery): CanvasRenderingContext2D | null {
  const g = canvas?.getContext("2d");
  if (!canvas || !g) return null;
  const fine = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(land.w * fine), Math.round(land.h * fine)];
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  g.setTransform(fine, 0, 0, fine, 0, 0);
  g.clearRect(0, 0, land.w, land.h);
  g.strokeStyle = inkOf(canvas);
  g.lineWidth = 2.5;
  g.lineCap = g.lineJoin = "round";
  return g;
}

const STEPS = 110;
/** The part of a path up to `upto`, where no land stands before it. */
export function drawPath(g: CanvasRenderingContext2D, land: Scenery, path: (s: number) => [number, number], upto: number, strength: number): void {
  let open = false;
  g.beginPath();
  for (let i = 0; i <= STEPS * upto; i++) {
    const [x, z] = path(i / STEPS);
    const y = land.height(x, z) + 0.008;
    if (land.hidden(x, y, z)) {
      open = false;
      continue;
    }
    const p = land.at(x, y, z);
    if (open) g.lineTo(p.x, p.y);
    else g.moveTo(p.x, p.y);
    open = true;
  }
  g.globalAlpha = strength;
  g.stroke();
  g.globalAlpha = 1;
}
