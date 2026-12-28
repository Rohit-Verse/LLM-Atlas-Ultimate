/**
 * A land of one's own in a part of a page, with a camera that goes where it is
 * told. The page draws names and paths over it, with every picture. The living
 * landscape of all models, behind whole pages, is `scene.ts`.
 */

import type { Ground } from "./ground";
import { createPace } from "./pace";
import { createSurface, project, seenFrom, type Eye, type V3 } from "./surface";

export interface Shot extends Omit<Eye, "fov"> {
  /** How far one can see. 1 is usual. */
  haze: number;
}

export interface SceneryOptions {
  ground: Ground;
  shot: Shot;
  day: boolean;
  sun?: V3;
  /** It has been seen before, and does not rise again. */
  risen?: boolean;
  /** After every picture. True while something of the page's own still moves. */
  onFrame: (land: Scenery, step: number) => boolean | void;
  /** The browser took the picture away. */
  onLost: () => void;
}

export interface Scenery {
  /** Fly there. */
  to: (shot: Shot) => void;
  sun: (from: V3) => void;
  day: (on: boolean) => void;
  /** Stands each peak at a share of its height, 0 to 1. */
  raise: (shares: ArrayLike<number>) => void;
  /** A place on the land as a place in the picture. */
  at: (x: number, y: number, z: number) => { x: number; y: number };
  height: (x: number, z: number) => number;
  /** Whether other land stands before a place. */
  hidden: (x: number, y: number, z: number) => boolean;
  readonly w: number;
  readonly h: number;
  /** How far it has risen since it first showed. */
  readonly rise: number;
  readonly calm: boolean;
  /** Something changed that it has to show. */
  wake: () => void;
  stop: () => void;
}

const FOV = 0.72;
/** The camera and the light are two thirds of the way there after so many milliseconds. */
const LAG = 290;
/** Without anybody doing anything, the water comes to rest after this. */
const REST = 12_000;
const KEYS = ["a", "e", "d", "x", "y", "z", "sx", "sy", "haze"] as const;

export function createScenery(canvas: HTMLCanvasElement, options: SceneryOptions): Scenery | null {
  const made = createSurface(canvas, options.ground);
  if (!made) return null;
  const surface = made;
  const { ground } = options;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let goal = options.shot;
  const cam = { ...goal };
  let day = options.day ? 1 : 0;
  let lightTo: V3 = options.sun ?? [-0.75, 0.62, -0.35];
  const light: V3 = [...lightTo];
  let rise = calm || options.risen ? 1 : 0;
  let w = 0;
  let h = 0;
  let eye: V3 = [0, 1, 1];
  let vp: Float32Array = new Float32Array(16);
  let seen = false;
  let frame = 0;
  let timer = 0;
  let last = 0;
  let clock = 0;
  let touched = performance.now();
  const kept = createPace();
  /** Whether the last picture was followed at once by this one. */
  let running = false;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  const land: Scenery = {
    to(shot) {
      if (KEYS.every((n) => shot[n] === goal[n])) return;
      goal = shot;
      wake();
    },
    sun(from) {
      lightTo = from;
      wake();
    },
    day(on) {
      day = on ? 1 : 0;
      wake();
    },
    raise(shares) {
      ground.raise(shares);
      surface.reshape();
      wake();
    },
    at: (x, y, z) => project(vp, x, y, z, w, h),
    height: ground.at,
    hidden(x, y, z) {
      for (let k = 3; k < 30; k++) {
        const f = k / 36;
        if (ground.at(x + (eye[0] - x) * f, z + (eye[2] - z) * f) > y + 0.016 + (eye[1] - y) * f) return true;
      }
      return false;
    },
    get w() {
      return w;
    },
    get h() {
      return h;
    },
    get rise() {
      return rise;
    },
    calm,
    wake,
    stop() {
      seen = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      sized.disconnect();
      watched.disconnect();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("scroll", wake);
      canvas.removeEventListener("webglcontextlost", lost);
      surface.stop();
    },
  };

  function draw(time: number) {
    frame = 0;
    if (!seen || !w) return;
    const step = Math.min(60, last ? time - last : 16);
    last = time;
    // A machine that cannot keep up gets less detail, and in the end a picture that comes to rest.
    if (!running) kept.pause();
    else if (kept.after(step)) surface.size(w, h, kept.detail);
    running = false;
    const slow = kept.tired;
    const k = calm ? 1 : 1 - Math.exp(-step / LAG);
    let off = 0;
    for (const n of KEYS) {
      off += Math.abs(goal[n] - cam[n]);
      cam[n] += (goal[n] - cam[n]) * k;
    }
    for (let i = 0; i < 3; i++) {
      off += Math.abs(lightTo[i] - light[i]);
      light[i] += (lightTo[i] - light[i]) * k;
    }
    rise = calm ? 1 : Math.min(1, rise + step / 2200);
    clock += step;
    pointer.sx += (pointer.x - pointer.sx) * k;
    pointer.sy += (pointer.y - pointer.sy) * k;

    const aspect = w / h;
    const a = cam.a + (calm || slow ? 0 : Math.sin(clock / 9000) * 0.05) + pointer.sx * 0.08;
    const d = cam.d * (aspect < 1.5 && w > 899 ? 1.5 / aspect : 1);
    ({ eye, vp } = seenFrom({ ...cam, a, e: cam.e - pointer.sy * 0.035, d, fov: FOV }, aspect));
    surface.draw({ vp, eye, sun: light, day, rise, time: clock / 1000, haze: cam.haze });

    const busy = options.onFrame(land, step);
    if (busy || rise < 1 || off > 0.004 || Math.abs(pointer.x - pointer.sx) + Math.abs(pointer.y - pointer.sy) > 0.004) {
      next();
      running = true;
    }
    // Now only the water moves, and half as many pictures do for that.
    else if (!calm && !slow && time - touched < REST && !timer) timer = window.setTimeout(() => ((timer = 0), next()), 22);
    else last = 0;
  }

  function next() {
    clearTimeout(timer);
    timer = 0;
    if (!frame) frame = requestAnimationFrame(draw);
  }

  /** Somebody did something: the next picture comes at once. */
  function wake() {
    touched = performance.now();
    if (seen) next();
  }

  const size = () => {
    [w, h] = [canvas.clientWidth, canvas.clientHeight];
    surface.size(w, h, kept.detail);
    wake();
  };
  const sized = new ResizeObserver(size);
  sized.observe(canvas);
  const watched = new IntersectionObserver(
    ([e]) => {
      seen = e.isIntersecting;
      last = 0;
      if (seen) wake();
    },
    { rootMargin: "80px" },
  );
  watched.observe(canvas);
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && !calm) {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    }
    wake();
  };
  window.addEventListener("pointermove", move, { passive: true });
  // Only asks for a picture, which then looks where the page stands.
  window.addEventListener("scroll", wake, { passive: true });
  const lost = (e: Event) => {
    e.preventDefault();
    options.onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  return land;
}
