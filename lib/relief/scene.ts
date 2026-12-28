/**
 * The land of `ground.ts` behind a page: a camera that flies from view to view,
 * and the names on the peaks. `surface.ts` draws it.
 *
 * Nothing here is React: it moves with every frame. `components/relief/land.tsx`
 * puts it on a page.
 */

import type { Ground, Peak } from "./ground";
import { createPace } from "./pace";
import type { ReliefView } from "./stage";
import { createSurface, project, seenFrom, type Eye, type Surface, type V3 } from "./surface";

export interface SceneOptions {
  /** Every model's peak, and the land they make. */
  peaks: readonly Peak[];
  ground: Ground;
  /** Where the names go: a box exactly over the picture. */
  names: HTMLElement;
  /** Rises out of the sea when it first shows. */
  view: ReliefView;
  about?: string | null;
  day: boolean;
  /** The address behind a name. */
  href: (id: string) => string;
  onPick: (id: string) => void;
  onHot?: (id: string | null) => void;
  /** Boxes on the screen that no name may cover. */
  keep: () => DOMRect[];
  /** Seen from above, the box that the whole land fits in. The full picture when left out. */
  room?: () => DOMRect | undefined;
  /** The browser took the picture away, as it does when many pages draw. */
  onLost: () => void;
}

export interface Scene {
  to: (view: ReliefView, about?: string | null) => void;
  day: (on: boolean) => void;
  /** Whose peaks stand. The others sink. Null is all. */
  show: (ids: ReadonlySet<string> | null) => void;
  hot: (id: string | null) => void;
  /** Look at the page again: something on it has moved. */
  measure: () => void;
  /** Nobody sees it: it stands still until somebody does. */
  rest: (on: boolean) => void;
  stop: () => void;
}

interface Camera extends Eye {
  /** How much of a map it is, seen from above. */
  flat: number;
}
interface View extends Camera {
  /** The most names there may be. */
  names: number;
}

const VIEWS = {
  home: { a: -0.2, e: 0.44, d: 2.9, x: 0.66, y: 0.12, z: 0.02, fov: 0.72, sx: 0.4, sy: -0.14, flat: 0, names: 8 },
  // The box is only as high as the land: the words stand over it.
  homeNarrow: { a: -0.2, e: 0.46, d: 3.1, x: 0.7, y: 0.14, z: 0, fov: 0.72, sx: 0, sy: -0.06, flat: 0, names: 4 },
  chat: { a: 0.35, e: 0.24, d: 3.3, x: 0.1, y: 0.1, z: 0, fov: 0.66, sx: 0.1, sy: -1.02, flat: 0, names: 0 },
  code: { a: -1.15, e: 0.22, d: 2.9, x: 0.1, y: 0.12, z: 0, fov: 0.66, sx: 0.1, sy: -0.92, flat: 0, names: 0 },
  // How far away and where on the screen depends on the room there is.
  compare: { a: 2.5, e: 0.22, d: 2.9, x: 0.1, y: 0.12, z: 0, fov: 0.66, sx: 0.1, sy: -0.86, flat: 0, names: 0 },
  projects: { a: 0.9, e: 0.22, d: 3, x: 0.2, y: 0.12, z: 0, fov: 0.66, sx: 0.1, sy: -0.86, flat: 0, names: 0 },
  sign: { a: 0.42, e: 0.3, d: 2.3, x: 0.62, y: 0.2, z: 0, fov: 0.72, sx: 0, sy: 0.05, flat: 0, names: 0 },
  // Looks at one peak, which stands in the middle of the room there is.
  peak: { a: -0.35, e: 0.36, d: 2, x: 0, y: 0, z: 0, fov: 0.66, sx: 0, sy: 0, flat: 0, names: 7 },
  models: { a: 0, e: 1.32, d: 4.75, x: 0, y: 0, z: 0, fov: 0.66, sx: 0, sy: 0, flat: 0.55, names: 60 },
} satisfies Record<string, View>;

const NARROW = 900;
/** Half of the land that has peaks on it, seen from above, with room for a name. */
const REACH = { x: 1.6, z: 0.98 };
/** Without a pointer moving, the water comes to rest after this. */
const REST = 12_000;
/** Where somebody works or reads a map the land lies still, and does not follow the pointer. */
const QUIET: ReadonlySet<ReliefView> = new Set(["chat", "code", "compare", "projects", "models"]);
const QUIET_REST = 4_000;

type Box = [left: number, top: number, right: number, bottom: number];
const cross2 = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const NAME = "absolute left-0 top-0 whitespace-nowrap rounded-lg px-2 text-[0.8125rem] font-medium leading-6 transition-[opacity,background-color,color] duration-200 bg-background/75 text-foreground opacity-0 group-data-[named]:opacity-100 group-data-[hot]:bg-foreground group-data-[hot]:text-background group-focus-visible:bg-foreground group-focus-visible:text-background";
const DOT = "absolute -left-[5px] -top-[5px] size-2.5 rounded-full bg-foreground shadow-[0_0_0_3px_rgb(var(--background)/.6)] after:absolute after:-inset-[17px] group-data-[hot]:bg-action";
const PEAK = "group absolute left-0 top-0 size-0 opacity-0 transition-opacity duration-300 pointer-events-none data-[on]:pointer-events-auto data-[on]:opacity-100 data-[hot]:z-[3] outline-none";

/** Null where the machine cannot draw it fast enough to be worth it. */
export function createScene(canvas: HTMLCanvasElement, options: SceneOptions): Scene | null {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const { peaks, ground } = options;
  const made = createSurface(canvas, ground);
  if (!made) return null;
  const surface: Surface = made;

  // -------------------------------------------------------------------------
  // What it stands at

  let view = options.view;
  let cam: Camera | null = null;
  let from: Camera | null = null;
  let went = 0;
  let born = 0;
  let rise = calm ? 1 : 0;
  let day = options.day ? 1 : 0;
  let hot: Peak | null = null;
  let shown: ReadonlySet<string> | null = null;
  const shares = new Float32Array(peaks.length).fill(1);
  let w = 0;
  let h = 0;
  let onScreen = true;
  let resting = false;
  let frame = 0;
  let last = 0;
  let keep: Box[] = [];
  let measured = -1e9;
  let found = -1e9;
  /** The time of the water, which can stand still. */
  let clock = 0;
  let pace = 1;
  let touched = performance.now();
  const kept = createPace();
  /** Whether the last picture was followed at once by this one. */
  let running = false;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  const lift = { by: 0, x: 0, z: 0 };

  /** Where the land lies when seen from above, and where it is on its way to. */
  let spot = { d: 4.75, sx: 0, sy: 0 };
  let spotTo: typeof spot | null = null;
  const peakOf = (id?: string | null) => peaks.find((p) => p.model && p.model.id === id) ?? null;
  let seenPeak = peakOf(options.about);
  const goal = (): View => (view === "home" && w < NARROW ? VIEWS.homeNarrow : view === "models" ? { ...VIEWS.models, ...spot } : view === "peak" ? { ...VIEWS.peak, ...spot, x: seenPeak?.x ?? 0.4, y: (seenPeak?.h ?? 0.4) * 0.62, z: seenPeak?.z ?? 0 } : VIEWS[view]);
  const stands = (p: Peak) => !!p.model && (!shown || shown.has(p.model.id));

  const labels = peaks.map((p) => {
    if (!p.model) return null;
    const { id, name, score, price } = p.model;
    const a = document.createElement("a");
    a.className = PEAK;
    a.href = options.href(id);
    a.draggable = false;
    a.setAttribute("aria-label", `${name}, score ${score}, $${price} per million tokens`);
    const point = document.createElement("i");
    point.className = DOT;
    const text = document.createElement("span");
    text.className = NAME;
    text.textContent = name;
    a.append(point, text);
    a.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      options.onPick(id);
    };
    const over = (on: boolean) => () => {
      if (on) setHot(p);
      else if (hot === p) setHot(null);
      else return;
      options.onHot?.(on ? id : null);
    };
    a.onpointerenter = a.onfocus = over(true);
    a.onpointerleave = a.onblur = over(false);
    options.names.append(a);
    return { a, text, wide: name.length * 7.4 + 16, at: "", left: "", on: false, named: false, hot: false, tab: 0 };
  });
  /** None are looked at: then nothing is done for them at all. */
  let nameless = false;
  /** How wide the names really are, once their letters are there. */
  const widths = () => {
    if (nameless) return;
    for (const l of labels) if (l) l.wide = l.text.offsetWidth || l.wide;
    wake();
  };
  void document.fonts?.ready.then(widths);

  function setHot(p: Peak | null) {
    hot = p;
    wake();
  }

  /** Whether other land stands before it. */
  const hidden = (p: Peak, y: number, eye: V3) => {
    for (let k = 3; k < 34; k++) {
      const f = k / 40;
      if (ground.at(p.x + (eye[0] - p.x) * f, p.z + (eye[2] - p.z) * f) > y + 0.016 + (eye[1] - y) * f) return true;
    }
    return false;
  };

  function measure(now: number) {
    measured = now;
    const own = canvas.getBoundingClientRect();
    keep = options.keep().filter((r) => r.width && r.height).map((r) => [r.left - own.left - 6, r.top - own.top - 6, r.right - own.left + 6, r.bottom - own.top + 6]);
  }

  function find() {
    if (!w || !h) return;
    const own = canvas.getBoundingClientRect();
    const r = options.room?.();
    const box = r && r.width > 80 && r.height > 80 ? r : own;
    const t = Math.tan(VIEWS.models.fov / 2);
    const to = {
      d: view === "peak" ? Math.max(1.5, Math.min(3.2, (1.02 * h) / (2 * t * box.height))) : Math.min(8, Math.max((REACH.x * h) / (t * box.width), (REACH.z * h) / (t * box.height))),
      sx: ((box.left + box.width / 2 - own.left) / w) * 2 - 1,
      sy: 1 - ((box.top + box.height / 2 - own.top) / h) * 2,
    };
    if (!spotTo) spot = to;
    spotTo = to;
  }

  function name(vp: Float32Array, most: number, arrived: boolean, eye: V3) {
    if (nameless !== !most) {
      nameless = !most;
      options.names.style.display = nameless ? "none" : "";
      if (!nameless) widths();
    }
    if (nameless) return;
    const taken: Box[] = [];
    let n = 0;
    const all = most > 20;
    const order = peaks.map((_, i) => i).sort((a, b) => Number(peaks[b] === hot) - Number(peaks[a] === hot) || (peaks[b].model?.score ?? 0) - (peaks[a].model?.score ?? 0));
    for (const i of order) {
      const p = peaks[i];
      const l = labels[i];
      if (!l) continue;
      const may = arrived && stands(p);
      // Gone already, and not to come back with this picture.
      if (!may && !l.on) continue;
      const y = ground.at(p.x, p.z) * (1 + (p === hot ? lift.by : 0)) + 0.012;
      const at = project(vp, p.x, y, p.z, w, h);
      const free = (b: Box) => !keep.some((k) => cross2(k, b));
      const inside = may && at.x > 14 && at.x < w - 14 && at.y > 40 && at.y < h - 14 && free([at.x - 8, at.y - 8, at.x + 8, at.y + 8]) && (all || !hidden(p, y, eye));
      const left = Math.max(8, Math.min(w - l.wide - 8, at.x - l.wide / 2));
      const box: Box = [left, at.y - 32, left + l.wide, at.y - 8];
      const can = inside;
      const text = can && (p === hot || ((all || n < most) && free(box) && !taken.some((t) => cross2(t, box))));
      if (text) {
        taken.push(box);
        n++;
      }
      const on = text || (can && all && !taken.some((t) => cross2(t, [at.x - 5, at.y - 5, at.x + 5, at.y + 5])));
      // Only what has changed is written: each word of it has the browser work out the look of the page again.
      if (on || l.on) {
        const [to, side] = [`translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`, `translate(${(left - at.x).toFixed(1)}px,-32px)`];
        if (to !== l.at) l.a.style.transform = l.at = to;
        if (side !== l.left) l.text.style.transform = l.left = side;
      }
      if (on !== l.on) l.a.toggleAttribute("data-on", (l.on = on));
      if (text !== l.named) l.a.toggleAttribute("data-named", (l.named = text));
      if ((p === hot) !== l.hot) l.a.toggleAttribute("data-hot", (l.hot = p === hot));
      // From above there are too many to go through one by one: there the arrow keys do it.
      const tab = on && view === "home" ? 0 : -1;
      if (tab !== l.tab) l.a.tabIndex = l.tab = tab;
    }
  }

  function draw(now: number) {
    frame = 0;
    if (!onScreen || resting || !w) return;
    const step = Math.min(60, now - last || 16);
    last = now;
    if (!born) born = now;
    // A machine that cannot keep up gets less detail, and in the end a picture that stands still.
    if (!running) kept.pause();
    else if (kept.after(step)) surface.size(w, h, kept.detail);
    running = false;
    const slow = kept.tired;

    if (view !== "models" && view !== "peak") spotTo = null;
    else if (!spotTo || now - found > 200) {
      found = now;
      find();
    }
    let shifting = false;
    if (spotTo)
      for (const n of ["d", "sx", "sy"] as const) {
        const off = spotTo[n] - spot[n];
        if (Math.abs(off) > 0.001 && !calm) shifting = true;
        spot[n] += off * (calm || !shifting ? 1 : 0.14);
      }
    const g = goal();
    const k = calm ? 1 : Math.min(1, (now - went) / 1500);
    const eased = 1 - (1 - k) ** 4;
    const next = { ...g };
    if (from) for (const n of Object.keys(from) as (keyof Camera)[]) next[n] = from[n] + (g[n] - from[n]) * eased;
    cam = next;
    if (k === 1) from = null;
    rise = calm ? 1 : Math.min(1, (now - born) / 2200);

    // Peaks that no longer fit sink, the others come back.
    let sinking = false;
    peaks.forEach((p, i) => {
      const to = !p.model || stands(p) ? 1 : 0;
      if (shares[i] === to) return;
      const by = calm ? 1 : step / 520;
      shares[i] = to > shares[i] ? Math.min(1, shares[i] + by) : Math.max(0, shares[i] - by);
      sinking = true;
    });
    if (sinking) {
      ground.raise(shares.map((s) => s * s * (3 - 2 * s)));
      surface.reshape();
    }

    const quiet = QUIET.has(view);
    pace += ((now - touched > (quiet ? QUIET_REST : REST) ? 0 : 1) - pace) * 0.03;
    clock += step * pace;
    pointer.sx += (pointer.x - pointer.sx) * 0.06;
    pointer.sy += (pointer.y - pointer.sy) * 0.06;
    const free = 1 - cam.flat;
    const drift = calm || slow ? 0 : Math.sin(clock / 9000) * 0.07 * free;
    const a = cam.a + drift + (calm ? 0 : pointer.sx * 0.09 * free);
    const e = cam.e - (calm ? 0 : pointer.sy * 0.04 * free);
    const aspect = w / h;
    const d = cam.d * (view !== "models" && view !== "peak" && aspect < 1.5 && w > 860 ? 1.5 / aspect : 1);
    const { eye, vp } = seenFrom({ ...cam, a, e, d }, aspect);
    lift.by += ((hot ? 0.22 : 0) - lift.by) * (calm ? 1 : 0.12);
    if (hot) [lift.x, lift.z] = [hot.x, hot.z];

    surface.draw({ vp, eye, day, rise, time: clock / 1000, flat: cam.flat, lift: [lift.x, lift.z, lift.by], sun: [-0.75 + pointer.sx * 0.5, 0.62, -0.35 + pointer.sy * 0.4] });

    if (g.names && now - measured > 400) measure(now);
    name(vp, g.names, rise > 0.72 && k > 0.75, eye);

    const moving = k < 1 || shifting || rise < 1 || sinking || Math.abs(pointer.x - pointer.sx) + Math.abs(pointer.y - pointer.sy) > 0.004 || Math.abs(lift.by - (hot ? 0.22 : 0)) > 0.002;
    if (moving) {
      wake();
      running = true;
    }
    else if (!calm && !slow && pace > 0.02) wake(true);
  }

  /** At rest only the water moves, and half as many pictures do for that. */
  let timer = 0;
  function wake(quiet = false) {
    if (frame) return;
    if (quiet) {
      if (!timer) timer = window.setTimeout(() => ((timer = 0), wake()), 22);
      return;
    }
    clearTimeout(timer);
    timer = 0;
    frame = requestAnimationFrame(draw);
  }

  // -------------------------------------------------------------------------
  // What it listens to

  const size = () => {
    const r = canvas.getBoundingClientRect();
    [w, h] = [r.width, r.height];
    surface.size(w, h, kept.detail);
    measured = -1e9;
    wake();
  };
  const sized = new ResizeObserver(size);
  sized.observe(canvas);
  const seen = new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    if (onScreen) wake();
  });
  seen.observe(canvas);
  const move = (e: PointerEvent) => {
    if (QUIET.has(view)) return;
    touched = performance.now();
    if (e.pointerType !== "touch") {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    }
    if (onScreen) wake();
  };
  window.addEventListener("pointermove", move, { passive: true });
  const lost = (e: Event) => {
    e.preventDefault();
    options.onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);

  return {
    to(next, about) {
      const other = peakOf(about);
      if (next === view && (next !== "peak" || other === seenPeak)) return;
      if (other) seenPeak = other;
      from = cam;
      view = next;
      went = touched = performance.now();
      if (QUIET.has(view)) pointer.x = pointer.y = 0;
      measured = -1e9;
      wake();
    },
    day(on) {
      day = on ? 1 : 0;
      wake();
    },
    show(ids) {
      shown = ids;
      wake();
    },
    hot(id) {
      setHot(peakOf(id));
    },
    measure() {
      measured = -1e9;
      wake();
    },
    rest(on) {
      resting = on;
      touched = performance.now();
      if (!on) wake();
    },
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      onScreen = false;
      sized.disconnect();
      seen.disconnect();
      window.removeEventListener("pointermove", move);
      canvas.removeEventListener("webglcontextlost", lost);
      for (const l of labels) l?.a.remove();
      surface.stop();
    },
  };
}
