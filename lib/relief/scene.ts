/**
 * Draws the land of `ground.ts`: a camera that flies from view to view, light
 * and water, and the names on the peaks. WebGL 2 without a library.
 *
 * Nothing here is React: it moves with every frame. `components/relief/land.tsx`
 * puts it on a page.
 */

import { COLS, DEEP, ROWS, WIDE, groundOf, knot, peaksOf, type Peak, type ReliefModel } from "./ground";
import type { ReliefView } from "./stage";

export interface SceneOptions {
  models: readonly ReliefModel[];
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

interface Camera {
  /** Turn, height, distance. */
  a: number;
  e: number;
  d: number;
  /** What it looks at. */
  x: number;
  y: number;
  z: number;
  fov: number;
  /** Moves the picture across the screen, so that words have their own room. */
  sx: number;
  sy: number;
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
/** The colour of the far distance: the page's own background. */
const SKY = { night: [0.027, 0.071, 0.086], day: [0.949, 0.969, 0.969] };
/** Without a pointer moving, the water comes to rest after this. */
const REST = 40_000;

const VERTEX = `#version 300 es
layout(location=0) in vec2 xz; layout(location=1) in float h; layout(location=2) in vec2 g;
uniform mat4 vp; uniform float rise; uniform vec3 lift;
out vec3 P; out vec2 G; out float H;
void main(){
  float up = max(h, 0.0), d = distance(xz, lift.xy), b = lift.z*exp(-d*d*26.0);
  vec2 bg = b*52.0*(xz-lift.xy);
  // The land rises out of the sea from the front to the back.
  float r = smoothstep(0.0, 1.0, clamp(rise*1.9 - (0.5 - xz.y/2.4)*0.9, 0.0, 1.0));
  H = h > 0.0 ? h*r*(1.0+b) : h;
  P = vec3(xz.x, up*r*(1.0+b), xz.y);
  G = h > 0.0 ? (g*(1.0+b) + bg*up)*r : vec2(0.0);
  gl_Position = vp*vec4(P, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float; in vec3 P; in vec2 G; in float H; out vec4 o;
uniform vec3 eye, sun, sky; uniform float time, flatness, day;
vec3 ramp(float t, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f){
  t *= 5.0;
  return t<1.0 ? mix(a,b,t) : t<2.0 ? mix(b,c,t-1.0) : t<3.0 ? mix(c,d,t-2.0) : t<4.0 ? mix(d,e,t-3.0) : mix(e,f,min(t-4.0,1.0));
}
float lines(float q, float wide, float from, float to){ float w = fwidth(q); return (1.0-smoothstep(0.0, wide, abs(fract(q-0.5)-0.5)/max(w,1e-4)))*smoothstep(from, to, w); }
void main(){
  vec3 N = normalize(vec3(G.x, 1.0, G.y)), L = normalize(sun), V = normalize(eye-P);
  float land = smoothstep(-0.002, 0.004, H), t = pow(clamp(H/0.62, 0.0, 1.0), 0.82);
  vec3 night = ramp(t, vec3(.055,.235,.255), vec3(.13,.40,.36), vec3(.42,.52,.30), vec3(.80,.60,.27), vec3(.86,.42,.17), vec3(.98,.93,.85));
  vec3 noon = ramp(t, vec3(.55,.76,.72), vec3(.50,.71,.60), vec3(.74,.77,.48), vec3(.95,.74,.38), vec3(.90,.47,.21), vec3(1.0,.97,.93));
  vec3 col = mix(night, noon, day);
  float s = dot(N, L), back = max(dot(N, normalize(vec3(-L.x,.5,-L.z))), 0.0);
  float lit = mix(.26 + .95*max(s,0.0) + .16*back, .62 + .46*max(s,0.0) + .10*back, day);
  col *= mix(lit, mix(.75 + .35*s, .84 + .20*s, day), flatness);
  if (day > .5) col = mix(col, col*vec3(.90,.97,1.06), (1.0-smoothstep(-.1,.5,s))*.6);
  // Contour lines, as thin at any distance. Every fifth is heavier.
  float thin = lines(H*40.0, 1.25, 1.2, .25)*land, bold = lines(H*8.0, 1.6, 1.2, .2)*land;
  col = mix(col, mix(col*1.55+.07, col*.70, day), thin*.34);
  col = mix(col, mix(col*1.8+.12, col*.52, day), bold*.42);
  // The sea: depth lines and a slow shimmer.
  float shore = smoothstep(-.075, 0.0, H);
  vec3 sea = mix(mix(vec3(.022,.085,.11), vec3(.035,.15,.175), shore), mix(vec3(.80,.905,.915), vec3(.66,.845,.86), shore), day);
  sea += mix(vec3(.05,.13,.14), vec3(-.16,-.09,-.08), day)*lines(H*90.0, 1.3, 1.0, .2)*.35;
  float wave = sin(P.x*42.0+time*.7+sin(P.z*31.0-time*.5)*1.7)*sin(P.z*57.0-time*.6);
  float glint = max(dot(reflect(-L, normalize(vec3(wave*.05, 1.0, wave*.04))), V), 0.0);
  sea += mix(vec3(.95,.72,.45)*.32, vec3(1.0,.98,.92)*.22, day)*pow(glint, 46.0);
  col = mix(sea, col, land);
  col += mix(vec3(.45,.8,.78)*.18, vec3(.30,.26,.20)*.35, day)*smoothstep(.012, 0.0, abs(H))*land;
  col = mix(col, sky, pow(1.0-max(dot(N,V),0.0), 3.0)*.32*land*(1.0-flatness)*day);
  col += sky*pow(1.0-max(dot(N,V),0.0), 3.0)*.32*land*(1.0-flatness)*(1.0-day);
  col = mix(col, sky, smoothstep(1.7, 4.3, length(P-eye))*max(0.0, 1.0-flatness*1.82)*.94);
  col = mix(col, sky, smoothstep(.72, .99, max(abs(P.x)/1.8, abs(P.z)/1.2)));
  o = vec4(col, 1.0);
}`;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function matrix(eye: V3, look: V3, fov: number, aspect: number, sx: number, sy: number): Float32Array {
  const f = unit(sub(look, eye));
  const r = unit(cross(f, [0, 1, 0]));
  const up = cross(r, f);
  const q = 1 / Math.tan(fov / 2);
  const [near, far] = [0.05, 9];
  const v = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -dot(r, eye), -dot(up, eye), dot(f, eye), 1];
  const p = [q / aspect, 0, 0, 0, 0, q, 0, 0, -sx, -sy, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) for (let k = 0; k < 4; k++) m[c * 4 + w] += p[k * 4 + w] * v[c * 4 + k];
  return m;
}

/** A place on the land as a place in the picture. */
export function project(vp: ArrayLike<number>, x: number, y: number, z: number, w: number, h: number): { x: number; y: number } {
  const q = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  return { x: ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / q / 2 + 0.5) * w, y: (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / q / 2) * h };
}

type Box = [left: number, top: number, right: number, bottom: number];
const cross2 = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const NAME = "absolute left-0 top-0 whitespace-nowrap rounded-lg px-2 text-[0.8125rem] font-medium leading-6 transition-[opacity,background-color,color] duration-200 bg-background/75 text-foreground opacity-0 group-data-[named]:opacity-100 group-data-[hot]:bg-foreground group-data-[hot]:text-background group-focus-visible:bg-foreground group-focus-visible:text-background";
const DOT = "absolute -left-[5px] -top-[5px] size-2.5 rounded-full bg-foreground shadow-[0_0_0_3px_rgb(var(--background)/.6)] after:absolute after:-inset-[17px] group-data-[hot]:bg-action";
const PEAK = "group absolute left-0 top-0 size-0 opacity-0 transition-opacity duration-300 pointer-events-none data-[on]:pointer-events-auto data-[on]:opacity-100 data-[hot]:z-[3] outline-none";

/** Null where the machine cannot draw it fast enough to be worth it. */
export function createScene(canvas: HTMLCanvasElement, options: SceneOptions): Scene | null {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
  if (!gl) return null;

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const peaks = peaksOf(options.models);
  const ground = groundOf(peaks);

  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const u = Object.fromEntries(["vp", "rise", "lift", "eye", "sun", "sky", "time", "flatness", "day"].map((n) => [n, gl.getUniformLocation(program, n)]));

  const buffer = (at: number, size: number, data: Float32Array, use: number) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, use);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
    return b;
  };
  const places = new Float32Array(COLS * ROWS * 2);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) places.set(knot(i, j), (j * COLS + i) * 2);
  buffer(0, 2, places, gl.STATIC_DRAW);
  const heights = buffer(1, 1, ground.heights, gl.DYNAMIC_DRAW);
  const slopes = buffer(2, 2, ground.slopes, gl.DYNAMIC_DRAW);
  const index = new Uint32Array((COLS - 1) * (ROWS - 1) * 6);
  for (let j = 0, k = 0; j < ROWS - 1; j++)
    for (let i = 0; i < COLS - 1; i++, k += 6) {
      const a = j * COLS + i;
      index.set([a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1], k);
    }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);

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
  let slow = false;
  let spent = 0;
  let count = 0;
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
    return { a, text, wide: name.length * 7.4 + 16 };
  });
  /** How wide the names really are, once their letters are there. */
  const widths = () => {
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
    const taken: Box[] = [];
    let n = 0;
    const all = most > 20;
    const order = peaks.map((_, i) => i).sort((a, b) => Number(peaks[b] === hot) - Number(peaks[a] === hot) || (peaks[b].model?.score ?? 0) - (peaks[a].model?.score ?? 0));
    for (const i of order) {
      const p = peaks[i];
      const l = labels[i];
      if (!l) continue;
      const y = ground.at(p.x, p.z) * (1 + (p === hot ? lift.by : 0)) + 0.012;
      const at = project(vp, p.x, y, p.z, w, h);
      const free = (b: Box) => !keep.some((k) => cross2(k, b));
      const inside = at.x > 14 && at.x < w - 14 && at.y > 40 && at.y < h - 14 && free([at.x - 8, at.y - 8, at.x + 8, at.y + 8]) && (all || !hidden(p, y, eye));
      const left = Math.max(8, Math.min(w - l.wide - 8, at.x - l.wide / 2));
      const box: Box = [left, at.y - 32, left + l.wide, at.y - 8];
      const can = !!most && arrived && inside && stands(p);
      const text = can && (p === hot || ((all || n < most) && free(box) && !taken.some((t) => cross2(t, box))));
      if (text) {
        taken.push(box);
        n++;
      }
      const on = text || (can && all && !taken.some((t) => cross2(t, [at.x - 5, at.y - 5, at.x + 5, at.y + 5])));
      l.a.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`;
      l.text.style.transform = `translate(${(left - at.x).toFixed(1)}px,-32px)`;
      l.a.toggleAttribute("data-on", on);
      l.a.toggleAttribute("data-named", text);
      l.a.toggleAttribute("data-hot", p === hot);
      // From above there are too many to go through one by one: there the arrow keys do it.
      l.a.tabIndex = on && view === "home" ? 0 : -1;
    }
  }

  function draw(now: number) {
    frame = 0;
    if (!onScreen || resting || !w || !gl) return;
    const step = Math.min(60, now - last || 16);
    last = now;
    if (!born) born = now;
    // A machine that cannot keep up gets a picture that stands still once the land is there.
    if (count++ > 8 && count < 60) {
      spent += step;
      if (count === 59 && spent / 50 > 42) slow = true;
    }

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
      gl.bindBuffer(gl.ARRAY_BUFFER, heights);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ground.heights);
      gl.bindBuffer(gl.ARRAY_BUFFER, slopes);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ground.slopes);
    }

    pace += ((now - touched > REST ? 0 : 1) - pace) * 0.03;
    clock += step * pace;
    pointer.sx += (pointer.x - pointer.sx) * 0.06;
    pointer.sy += (pointer.y - pointer.sy) * 0.06;
    const free = 1 - cam.flat;
    const drift = calm || slow ? 0 : Math.sin(clock / 9000) * 0.07 * free;
    const a = cam.a + drift + (calm ? 0 : pointer.sx * 0.09 * free);
    const e = cam.e - (calm ? 0 : pointer.sy * 0.04 * free);
    const aspect = w / h;
    const d = cam.d * (view !== "models" && view !== "peak" && aspect < 1.5 && w > 860 ? 1.5 / aspect : 1);
    const look: V3 = [cam.x, cam.y, cam.z];
    const eye: V3 = [look[0] + Math.sin(a) * Math.cos(e) * d, look[1] + Math.sin(e) * d, look[2] + Math.cos(a) * Math.cos(e) * d];
    const vp = matrix(eye, look, cam.fov, aspect, cam.sx, cam.sy);
    lift.by += ((hot ? 0.22 : 0) - lift.by) * (calm ? 1 : 0.12);
    if (hot) [lift.x, lift.z] = [hot.x, hot.z];

    const sky = day ? SKY.day : SKY.night;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(sky[0], sky[1], sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(u.vp, false, vp);
    gl.uniform1f(u.rise, rise);
    gl.uniform3f(u.lift, lift.x, lift.z, lift.by);
    gl.uniform3fv(u.eye, eye);
    gl.uniform3fv(u.sky, sky);
    gl.uniform3f(u.sun, -0.75 + pointer.sx * 0.5, 0.62, -0.35 + pointer.sy * 0.4);
    gl.uniform1f(u.time, clock / 1000);
    gl.uniform1f(u.flatness, cam.flat);
    gl.uniform1f(u.day, day);
    gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0);

    if (g.names && now - measured > 400) measure(now);
    name(vp, g.names, rise > 0.72 && k > 0.75, eye);

    const moving = k < 1 || shifting || rise < 1 || sinking || Math.abs(pointer.x - pointer.sx) + Math.abs(pointer.y - pointer.sy) > 0.004 || Math.abs(lift.by - (hot ? 0.22 : 0)) > 0.002;
    if (moving) wake();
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
    const fine = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = Math.max(1, Math.round(w * fine));
    canvas.height = Math.max(1, Math.round(h * fine));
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
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
