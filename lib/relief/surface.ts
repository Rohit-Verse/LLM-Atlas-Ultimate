/**
 * Draws the land of `ground.ts` as light, water and contour lines. WebGL 2
 * without a library. Where it is seen from, and when, the scenes decide.
 */

import { HOW } from "./able";
import { COLS, ROWS, knot, type Ground } from "./ground";

/** Where the camera stands. */
export interface Eye {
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
}

export interface Look {
  vp: Float32Array;
  eye: V3;
  sun: V3;
  /** 1 by day, 0 at night. */
  day: number;
  /** How far the whole land has risen out of the sea. */
  rise: number;
  /** Of the water, in seconds. */
  time: number;
  /** How much of a map it is, seen from above. */
  flat?: number;
  /** A place on the land that stands a little higher, and by how much. */
  lift?: V3;
  /** How far one can see. 1 is usual. */
  haze?: number;
}

export interface Surface {
  /** `detail` is 1 for all there is, and less on a machine that cannot keep up. See `./pace`. */
  size: (w: number, h: number, detail?: number) => void;
  draw: (look: Look) => void;
  /** The ground has changed. */
  reshape: () => void;
  stop: () => void;
}

/** A large screen has more points than a landscape behind words needs, and every one is paid for with each picture. */
const MOST_POINTS = 3_000_000;

/** The colour of the far distance: the page's own background. */
const SKY = { night: [0.027, 0.071, 0.086], day: [0.949, 0.969, 0.969] };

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
uniform vec3 eye, sun, sky; uniform float time, flatness, day, haze;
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
  col = mix(col, sky, smoothstep(1.7, 4.3, length(P-eye)/haze)*max(0.0, 1.0-flatness*1.82)*.94);
  col = mix(col, sky, smoothstep(.72, .99, max(abs(P.x)/1.8, abs(P.z)/1.2)));
  o = vec4(col, 1.0);
}`;

export type V3 = [number, number, number];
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


/** What a camera sees there. */
export function seenFrom(c: Eye, aspect: number): { eye: V3; vp: Float32Array } {
  const look: V3 = [c.x, c.y, c.z];
  const eye: V3 = [look[0] + Math.sin(c.a) * Math.cos(c.e) * c.d, look[1] + Math.sin(c.e) * c.d, look[2] + Math.cos(c.a) * Math.cos(c.e) * c.d];
  return { eye, vp: matrix(eye, look, c.fov, aspect, c.sx, c.sy) };
}

/** Null where it cannot be drawn. */
export function createSurface(canvas: HTMLCanvasElement, ground: Ground): Surface | null {
  const gl = canvas.getContext("webgl2", HOW);
  if (!gl) return null;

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
  const u = Object.fromEntries(["vp", "rise", "lift", "eye", "sun", "sky", "time", "flatness", "day", "haze"].map((n) => [n, gl.getUniformLocation(program, n)]));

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

  return {
    size(w, h, detail = 1) {
      const fine = Math.min(window.devicePixelRatio || 1, 1.75, Math.sqrt(MOST_POINTS / Math.max(1, w * h))) * detail;
      const [x, y] = [Math.max(1, Math.round(w * fine)), Math.max(1, Math.round(h * fine))];
      // Setting it empties the picture, even to what it was.
      if (canvas.width !== x) canvas.width = x;
      if (canvas.height !== y) canvas.height = y;
    },
    draw({ vp, eye, sun, day, rise, time, flat = 0, lift = [0, 0, 0], haze = 1 }) {
      const sky = day ? SKY.day : SKY.night;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(sky[0], sky[1], sky[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(u.vp, false, vp);
      gl.uniform1f(u.rise, rise);
      gl.uniform3fv(u.lift, lift);
      gl.uniform3fv(u.eye, eye);
      gl.uniform3fv(u.sky, sky);
      gl.uniform3fv(u.sun, sun);
      gl.uniform1f(u.time, time);
      gl.uniform1f(u.flatness, flat);
      gl.uniform1f(u.day, day);
      gl.uniform1f(u.haze, haze);
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0);
    },
    reshape() {
      gl.bindBuffer(gl.ARRAY_BUFFER, heights);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ground.heights);
      gl.bindBuffer(gl.ARRAY_BUFFER, slopes);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, ground.slopes);
    },
    stop() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
