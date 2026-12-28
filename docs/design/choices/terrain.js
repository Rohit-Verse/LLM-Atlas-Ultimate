/* The landscape of design 1: every rated model is a peak. Left to right is price,
   front to back is the day it came out, height is its score. WebGL 2, no library. */
function Terrain(canvas, labelBox, models, { onPick } = {}) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const NX = 300, NZ = 200, W = 3.6, D = 2.4;

  // Where each model stands.
  const lp = models.map((m) => Math.log10(m.price)), t = models.map((m) => Date.parse(m.date));
  const [p0, p1, t0, t1] = [Math.min(...lp), Math.max(...lp), Math.min(...t), Math.max(...t)];
  const top = Math.max(...models.map((m) => m.score));
  const peaks = models.map((m, i) => {
    const s = m.score / top;
    // A little apart from its neighbours, always the same way.
    const a = i * 2.4, r = 0.035 + (i % 5) * 0.016;
    return { m, x: ((lp[i] - p0) / (p1 - p0) - 0.5) * W * 0.8 + Math.cos(a) * r, z: ((t[i] - t0) / (t1 - t0) - 0.5) * D * 0.66 + Math.sin(a) * r, h: 0.1 + Math.pow(s, 1.7) * 0.62, w: 0.09 + s * 0.085 };
  });

  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const smooth = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
  const ridged = (x, y) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < 5; o++) { s += a * (1 - Math.abs(smooth(x * f + o * 17, y * f - o * 9) * 2 - 1)); f *= 2.05; a *= 0.5; } return s; };
  const ground = (x, z) => {
    let s = 0;
    for (const p of peaks) { const dx = (x - p.x) / p.w, dz = (z - p.z) / (p.w * 0.92), q = dx * dx + dz * dz; if (q < 30) { const g = p.h * Math.exp(-Math.pow(q, 0.72) * 0.85); s += g * g * g; } }
    const land = Math.cbrt(s);
    const rough = ridged(x * 3.1 + 4, z * 3.1 + 2);
    const edge = Math.max(0, 1 - Math.pow(Math.max(Math.abs(x) / (W * 0.5), Math.abs(z) / (D * 0.5)), 5));
    return (land * (0.72 + rough * 0.4) + (rough - 0.55) * 0.075) * edge - 0.012 - (1 - edge) * 0.05;
  };

  const at = (i, j) => [(i / (NX - 1) - 0.5) * W, (j / (NZ - 1) - 0.5) * D];
  const H = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const [x, z] = at(i, j); H[j * NX + i] = ground(x, z); }
  // Each model's name stands on the ground right there.
  for (const p of peaks) p.y = Math.max(0, ground(p.x, p.z));
  const verts = new Float32Array(NX * NZ * 6);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, [x, z] = at(i, j);
    const hx = H[j * NX + Math.min(NX - 1, i + 1)] - H[j * NX + Math.max(0, i - 1)], hz = H[Math.min(NZ - 1, j + 1) * NX + i] - H[Math.max(0, j - 1) * NX + i];
    verts.set([x, z, H[k], -hx / (2 * W / (NX - 1)), -hz / (2 * D / (NZ - 1)), 0], k * 6);
  }
  const index = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  for (let j = 0, k = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) { const a = j * NX + i; index.set([a, a + NX, a + 1, a + 1, a + NX, a + NX + 1], k); k += 6; }

  const vs = `#version 300 es
  layout(location=0) in vec2 xz; layout(location=1) in float h; layout(location=2) in vec2 g;
  uniform mat4 vp; uniform float rise; uniform vec3 lift;
  out vec3 P; out vec2 G; out float Hh;
  void main(){
    float up = max(h,0.0); float d = distance(xz, lift.xy); float b = lift.z*exp(-d*d*26.0);
    vec2 bg = b*52.0*(xz-lift.xy);
    // The land rises out of the sea from the front to the back.
    float r = smoothstep(0.0,1.0, clamp(rise*1.9 - (0.5 - xz.y/2.4)*0.9, 0.0, 1.0));
    float y = up*r*(1.0+b); Hh = h>0.0 ? h*r*(1.0+b) : h; P = vec3(xz.x, y, xz.y);
    G = h>0.0 ? (g*(1.0+b) + bg*up)*r : vec2(0.0); gl_Position = vp*vec4(P,1.0);
  }`;
  const fs = `#version 300 es
  precision highp float; in vec3 P; in vec2 G; in float Hh; out vec4 o;
  uniform vec3 eye, sun, sky; uniform float time, flat_, dim;
  vec3 ramp(float t){
    vec3 a=vec3(.055,.235,.255), b=vec3(.13,.40,.36), c=vec3(.42,.52,.30), d=vec3(.80,.60,.27), e=vec3(.86,.42,.17), f=vec3(.98,.93,.85);
    t*=5.; return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):t<3.?mix(c,d,t-2.):t<4.?mix(d,e,t-3.):mix(e,f,min(t-4.,1.));
  }
  void main(){
    vec3 N = normalize(vec3(G.x,1.0,G.y)); vec3 L = normalize(sun); vec3 V = normalize(eye-P);
    float land = smoothstep(-0.002,0.004,Hh);
    float t = clamp(Hh/0.62,0.,1.);
    vec3 col = ramp(pow(t,.82));
    float sh = dot(N,L); float lit = .26 + .95*max(sh,0.) + .16*max(dot(N,normalize(vec3(-L.x,.5,-L.z))),0.);
    col *= mix(lit, .75+.35*sh, flat_);
    // Contour lines, one for every five points of score, as thin at any distance.
    float q = Hh*40.; float w = fwidth(q); float line = 1.-smoothstep(0.,1.25,abs(fract(q-.5)-.5)/max(w,1e-4)); line *= smoothstep(1.2,.25,w);
    float q5 = Hh*8.; float w5 = fwidth(q5); float bold = (1.-smoothstep(0.,1.6,abs(fract(q5-.5)-.5)/max(w5,1e-4)))*smoothstep(1.2,.2,w5);
    col = mix(col, col*1.55+vec3(.07), line*.34*land); col = mix(col, col*1.8+vec3(.12), bold*.42*land);
    // Sea: depth lines and a slow shimmer.
    vec3 sea = mix(vec3(.022,.085,.11), vec3(.035,.15,.175), smoothstep(-.075,0.,Hh));
    float sq = Hh*90.; float sw = fwidth(sq); sea += vec3(.05,.13,.14)*(1.-smoothstep(0.,1.3,abs(fract(sq-.5)-.5)/max(sw,1e-4)))*.35*smoothstep(1.,.2,sw);
    float wv = sin(P.x*42.+time*.7+sin(P.z*31.-time*.5)*1.7)*sin(P.z*57.-time*.6); vec3 R = reflect(-L, normalize(vec3(wv*.05,1.,wv*.04)));
    sea += vec3(.95,.72,.45)*pow(max(dot(R,V),0.),46.)*.32;
    col = mix(sea,col,land); col += vec3(.45,.8,.78)*.18*smoothstep(.012,.0,abs(Hh))*land;
    float rim = pow(1.-max(dot(N,V),0.),3.); col += sky*rim*.32*land*(1.-flat_);
    float far = length(P-eye); col = mix(col, sky, smoothstep(1.7,4.3,far)*max(0.,1.-flat_*1.82)*.94);
    float e = max(abs(P.x)/1.8, abs(P.z)/1.2); col = mix(col, sky, smoothstep(.72,.99,e));
    o = vec4(mix(col, sky, dim), 1.);
  }`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog); const U = (n) => gl.getUniformLocation(prog, n); const u = Object.fromEntries(["vp", "rise", "lift", "eye", "sun", "sky", "time", "flat_", "dim"].map((n) => [n, U(n)]));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  [[0, 2, 0], [1, 1, 8], [2, 2, 12]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 24, o); });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); gl.enable(gl.DEPTH_TEST);
  const SKY = [0.027, 0.071, 0.086]; gl.clearColor(...SKY, 1); gl.uniform3fv(u.sky, SKY);

  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  const matrix = (eye, look, fov, asp, sx, sy) => {
    const f = unit(sub(look, eye)), r = unit(cross(f, [0, 1, 0])), up = cross(r, f), q = 1 / Math.tan(fov / 2), n = 0.05, z = 9;
    const v = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -dot(r, eye), -dot(up, eye), dot(f, eye), 1];
    // sx, sy move the picture across the screen, so that words have their own room.
    const p = [q / asp, 0, 0, 0, 0, q, 0, 0, -sx, -sy, (z + n) / (n - z), -1, 0, 0, (2 * z * n) / (n - z), 0];
    const m = new Float32Array(16); for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) for (let k = 0; k < 4; k++) m[c * 4 + w] += p[k * 4 + w] * v[c * 4 + k]; return m;
  };

  // Where one looks from: turn, height, distance, what one looks at, field, shift, how much of a map, how far faded.
  const VIEWS = {
    home: { a: -0.2, e: 0.44, d: 2.9, x: 0.66, y: 0.12, z: 0.02, fov: 0.72, sx: 0.4, sy: -0.14, flat: 0, dim: 0, names: 8 },
    homeNarrow: { a: -0.2, e: 0.5, d: 3.3, x: 0.72, y: 0.1, z: 0, fov: 0.72, sx: 0, sy: -0.5, flat: 0, dim: 0, names: 3 },
    chat: { a: 0.35, e: 0.17, d: 2.5, x: 0.1, y: 0.12, z: 0, fov: 0.66, sx: 0.1, sy: -0.78, flat: 0, dim: 0, names: 0 },
    talk: { a: 0.35, e: 0.12, d: 2.1, x: 0, y: 0.3, z: 0, fov: 0.66, sx: 0, sy: -1.1, flat: 0, dim: 0.9, names: 0 },
    code: { a: -1.15, e: 0.2, d: 2.6, x: 0.1, y: 0.12, z: 0, fov: 0.66, sx: 0.1, sy: -0.8, flat: 0, dim: 0, names: 0 },
    models: { a: 0, e: 1.32, d: 4.75, x: 0, y: 0, z: 0, fov: 0.66, sx: -0.135, sy: -0.13, flat: 0.55, dim: 0, names: 45 },
    modelsNarrow: { a: 0, e: 1.36, d: 6.2, x: 0, y: 0, z: 0, fov: 0.66, sx: 0, sy: 0.25, flat: 0.55, dim: 0, names: 45 },
  };
  let view = "home", cam = null, from = null, went = 0, rise = calm ? 1 : 0, born = 0, frame = 0, last = 0, seen = true, w = 0, h = 0, hot = null, keep = [], shown = () => true;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0, lift: 0, lx: 0, lz: 0, on: false };
  const goal = () => VIEWS[view === "home" && w < 900 ? "homeNarrow" : view === "models" && w < 861 ? "modelsNarrow" : view];
  const ease = (k) => 1 - Math.pow(1 - k, 4);

  const names = peaks.map((p) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "peak"; b.innerHTML = `<i></i><span>${p.m.name}</span>`;
    b.setAttribute("aria-label", `${p.m.name}, score ${p.m.score}, $${p.m.price} per million tokens`);
    b.onclick = () => onPick?.(p.m); b.onpointerenter = b.onfocus = () => { hot = p; wake(); }; b.onpointerleave = b.onblur = () => { if (hot === p) hot = null; wake(); };
    labelBox.append(b); return b;
  });

  const heightAt = (x, z) => { const i = Math.round((x / W + 0.5) * (NX - 1)), j = Math.round((z / D + 0.5) * (NZ - 1)); return i < 0 || j < 0 || i >= NX || j >= NZ ? 0 : Math.max(0, H[j * NX + i]); };
  const hidden = (p, eye) => { for (let k = 3; k < 34; k++) { const f = k / 40, x = p.x + (eye[0] - p.x) * f, z = p.z + (eye[2] - p.z) * f; if (heightAt(x, z) > p.y + 0.012 + (eye[1] - p.y) * f + 0.004) return true; } return false; };

  let quick = 0, count = 0, slow = false;
  function draw(now) {
    frame = 0; if (!seen || !w) return;
    const dt = Math.min(60, now - last || 16); last = now; if (!born) born = now;
    // On a slow machine it stands still once it has risen.
    if (count++ > 8 && count < 60) { quick += dt; if (count === 59 && quick / 50 > 42) slow = true; }
    const g = goal(); if (!cam) cam = { ...g };
    const k = calm ? 1 : Math.min(1, (now - went) / 1500);
    for (const n in g) cam[n] = from ? from[n] + (g[n] - from[n]) * ease(k) : g[n];
    rise = calm ? 1 : Math.min(1, (now - born) / 2200);
    mouse.sx += (mouse.x - mouse.sx) * 0.06; mouse.sy += (mouse.y - mouse.sy) * 0.06;
    const drift = calm || slow ? 0 : Math.sin(now / 9000) * 0.07 * (1 - cam.flat);
    const a = cam.a + drift + mouse.sx * 0.09 * (1 - cam.flat), e = cam.e - mouse.sy * 0.04 * (1 - cam.flat);
    const look = [cam.x, cam.y, cam.z], asp = w / h, d = cam.d * (asp < 1.5 && w > 860 ? 1.5 / asp : 1);
    const eye = [look[0] + Math.sin(a) * Math.cos(e) * d, look[1] + Math.sin(e) * d, look[2] + Math.cos(a) * Math.cos(e) * d];
    const vp = matrix(eye, look, cam.fov, asp, cam.sx, cam.sy);
    const l = hot; mouse.lift += ((l ? 0.22 : 0) - mouse.lift) * 0.12; if (l) { mouse.lx = l.x; mouse.lz = l.z; }
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(u.vp, false, vp); gl.uniform1f(u.rise, rise); gl.uniform3f(u.lift, mouse.lx, mouse.lz, mouse.lift); gl.uniform3fv(u.eye, eye);
    gl.uniform3f(u.sun, -0.75 + mouse.sx * 0.5, 0.62, -0.35 + mouse.sy * 0.4); gl.uniform1f(u.time, now / 1000); gl.uniform1f(u.flat_, cam.flat); gl.uniform1f(u.dim, cam.dim);
    gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0);
    label(vp, g.names, k, eye);
    const moving = k < 1 || rise < 1 || Math.abs(mouse.x - mouse.sx) + Math.abs(mouse.y - mouse.sy) > 0.004 || (l ? mouse.lift < 0.218 : mouse.lift > 0.002);
    if (moving || (!calm && !slow && cam.dim < 0.8)) wake();
  }
  function label(vp, most, k, eye) {
    const taken = []; let n = 0;
    const show = most && rise > 0.72 && (k > 0.75);
    const order = peaks.map((p, i) => i).sort((a, b) => (peaks[b] === hot) - (peaks[a] === hot) || peaks[b].m.score - peaks[a].m.score);
    for (const i of order) {
      const p = peaks[i], b = names[i], y = p.y * (1 + (p === hot ? mouse.lift : 0)) + 0.012;
      const q = vp[3] * p.x + vp[7] * y + vp[11] * p.z + vp[15], x = ((vp[0] * p.x + vp[4] * y + vp[8] * p.z + vp[12]) / q * 0.5 + 0.5) * w, v = (0.5 - (vp[1] * p.x + vp[5] * y + vp[9] * p.z + vp[13]) / q * 0.5) * h;
      const wide = p.m.name.length * 6.9 + 18, own = shown(p.m), inKeep = (l, top, r, b) => keep.some((o) => o[0] < r && o[2] > l && o[1] < b && o[3] > top);
      const inside = x > 14 && x < w - 14 && v > 60 && v < h - 14 && !inKeep(x - 8, v - 8, x + 8, v + 8) && (most > 20 || !hidden(p, eye));
      let left = x - wide / 2; left = Math.max(8, Math.min(w - wide - 8, left));
      const box = [left, v - 32, left + wide, v - 8];
      const clear = inside && own && !inKeep(...box) && taken.every((o) => o[0] > box[2] || o[2] < box[0] || o[1] > box[3] || o[3] < box[1]);
      const on = show && inside && own && (most > 20 || n < most || p === hot); const text = on && (clear || p === hot);
      if (text) { taken.push(box); n++; }
      const dot = on && (text || (most > 20 && !taken.some((o) => o[0] < x + 5 && o[2] > x - 5 && o[1] < v + 5 && o[3] > v - 5)));
      b.style.transform = `translate(${x.toFixed(1)}px,${v.toFixed(1)}px)`; b.firstElementChild.nextElementSibling.style.transform = `translate(${(left - x).toFixed(1)}px,-32px)`;
      b.classList.toggle("on", !!dot); b.classList.toggle("named", !!text); b.classList.toggle("hot", p === hot); b.tabIndex = dot ? 0 : -1;
    }
  }
  function wake() { if (!frame) frame = requestAnimationFrame(draw); }
  const size = () => { const r = canvas.getBoundingClientRect(); w = r.width; h = r.height; const s = Math.min(devicePixelRatio || 1, 1.75); canvas.width = Math.round(w * s); canvas.height = Math.round(h * s); wake(); };
  const watch = new ResizeObserver(size); watch.observe(canvas);
  const eyeOn = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) wake(); }); eyeOn.observe(canvas);
  addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; mouse.x = (e.clientX / innerWidth) * 2 - 1; mouse.y = (e.clientY / innerHeight) * 2 - 1; wake(); });
  return { to(v) { if (v === view) return; from = cam && { ...cam }; view = v; went = performance.now(); wake(); }, keep(r) { keep = r; wake(); }, filter(f) { shown = f; wake(); }, wake, get view() { return view; } };
}
