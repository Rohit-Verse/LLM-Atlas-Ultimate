/* A piece of the Atlas landscape for option 2: the same light, water and contour lines as lib/relief/scene.ts,
   with mountains of one's own, a time at which each rises, and a camera that follows. WebGL 2, no library. */
function Land(canvas, { peaks, view, rough = 1, timed = false, sun = [-0.75, 0.62, -0.35], onFrame }) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const NX = 280, NZ = 190, W = 3.6, D = 2.4;
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const smooth = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
  const ridged = (x, y) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < 5; o++) { s += a * (1 - Math.abs(smooth(x * f + o * 17, y * f - o * 9) * 2 - 1)); f *= 2.05; a *= 0.5; } return s; };
  /** Height, and when the ground here rises: that of whichever mountain it belongs to. */
  const ground = (x, z) => {
    let s = 0, b = 0;
    for (const p of peaks) { const dx = (x - p.x) / p.w, dz = (z - p.z) / (p.w * 0.92), q = dx * dx + dz * dz; if (q < 30) { const g = p.h * Math.exp(-Math.pow(q, 0.72) * 0.85), c = g * g * g; s += c; b += c * (p.t ?? 0); } }
    const r = ridged(x * 3.1 + 4, z * 3.1 + 2), edge = Math.max(0, 1 - Math.pow(Math.max(Math.abs(x) / (W * 0.5), Math.abs(z) / (D * 0.5)), 5));
    return [(Math.cbrt(s) * (0.86 + (r - 0.35) * 0.4 * rough) + (r - 0.55) * 0.075) * edge - 0.012 - (1 - edge) * 0.05, s > 1e-9 ? b / s : 0];
  };
  const H = new Float32Array(NX * NZ), B = new Float32Array(NX * NZ), verts = new Float32Array(NX * NZ * 6);
  const X = (i) => (i / (NX - 1) - 0.5) * W, Z = (j) => (j / (NZ - 1) - 0.5) * D;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) [H[j * NX + i], B[j * NX + i]] = ground(X(i), Z(j));
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, hx = H[j * NX + Math.min(NX - 1, i + 1)] - H[j * NX + Math.max(0, i - 1)], hz = H[Math.min(NZ - 1, j + 1) * NX + i] - H[Math.max(0, j - 1) * NX + i];
    verts.set([X(i), Z(j), H[k], -hx / (2 * W / (NX - 1)), -hz / (2 * D / (NZ - 1)), B[k]], k * 6);
  }
  const index = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  for (let j = 0, k = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) { const a = j * NX + i; index.set([a, a + NX, a + 1, a + 1, a + NX, a + NX + 1], k); k += 6; }
  const vs = `#version 300 es
  layout(location=0) in vec2 xz; layout(location=1) in float h; layout(location=2) in vec2 g; layout(location=3) in float birth;
  uniform mat4 vp; uniform float rise, now, timed; out vec3 P; out vec2 G; out float Hh; out float fresh;
  void main(){
    float all = smoothstep(0.,1., clamp(rise*1.9-(.5-xz.y/2.4)*.9, 0., 1.));
    float mine = smoothstep(birth-.004, birth+.05, now), r = mix(all, mine, timed);
    fresh = timed*mine*(1.-smoothstep(birth+.05, birth+.16, now));
    Hh = h>0. ? h*r-(1.-r)*.03 : h; float y = max(Hh,0.); P = vec3(xz.x,y,xz.y); G = Hh>0. ? g*r : vec2(0.); gl_Position = vp*vec4(P,1.);
  }`;
  const fs = `#version 300 es
  precision highp float; in vec3 P; in vec2 G; in float Hh; in float fresh; out vec4 o; uniform vec3 eye, sun, sky; uniform float time, day, haze;
  vec3 ramp(float t, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e, vec3 f){ t*=5.; return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):t<3.?mix(c,d,t-2.):t<4.?mix(d,e,t-3.):mix(e,f,min(t-4.,1.)); }
  float lines(float q, float wide, float from, float to){ float w=fwidth(q); return (1.-smoothstep(0.,wide,abs(fract(q-.5)-.5)/max(w,1e-4)))*smoothstep(from,to,w); }
  void main(){
    vec3 N=normalize(vec3(G.x,1.,G.y)), L=normalize(sun), V=normalize(eye-P); float land=smoothstep(-.002,.004,Hh), t=pow(clamp(Hh/.62,0.,1.),.82);
    vec3 col=mix(ramp(t,vec3(.055,.235,.255),vec3(.13,.40,.36),vec3(.42,.52,.30),vec3(.80,.60,.27),vec3(.86,.42,.17),vec3(.98,.93,.85)), ramp(t,vec3(.55,.76,.72),vec3(.50,.71,.60),vec3(.74,.77,.48),vec3(.95,.74,.38),vec3(.90,.47,.21),vec3(1.,.97,.93)), day);
    float s=dot(N,L), back=max(dot(N,normalize(vec3(-L.x,.5,-L.z))),0.); col*=mix(.26+.95*max(s,0.)+.16*back, .62+.46*max(s,0.)+.10*back, day);
    if(day>.5) col=mix(col,col*vec3(.90,.97,1.06),(1.-smoothstep(-.1,.5,s))*.6);
    float thin=lines(Hh*40.,1.25,1.2,.25)*land, bold=lines(Hh*8.,1.6,1.2,.2)*land; col=mix(col,mix(col*1.55+.07,col*.70,day),thin*.34); col=mix(col,mix(col*1.8+.12,col*.52,day),bold*.42);
    col+=vec3(.95,.45,.14)*fresh*mix(.55,.3,day)*land*smoothstep(.02,.3,Hh);
    float shore=smoothstep(-.075,0.,Hh); vec3 sea=mix(mix(vec3(.022,.085,.11),vec3(.035,.15,.175),shore), mix(vec3(.80,.905,.915),vec3(.66,.845,.86),shore), day);
    sea+=mix(vec3(.05,.13,.14),vec3(-.16,-.09,-.08),day)*lines(Hh*90.,1.3,1.,.2)*.35;
    float wv=sin(P.x*42.+time*.7+sin(P.z*31.-time*.5)*1.7)*sin(P.z*57.-time*.6); sea+=mix(vec3(.95,.72,.45)*.32,vec3(1.,.98,.92)*.22,day)*pow(max(dot(reflect(-L,normalize(vec3(wv*.05,1.,wv*.04))),V),0.),46.);
    col=mix(sea,col,land); col+=mix(vec3(.45,.8,.78)*.18,vec3(.30,.26,.20)*.35,day)*smoothstep(.012,0.,abs(Hh))*land;
    float rim=pow(1.-max(dot(N,V),0.),3.)*.32*land; col=mix(col+sky*rim, mix(col,sky,rim), day);
    col=mix(col,sky,smoothstep(1.7,4.3,length(P-eye)/haze)*.94); col=mix(col,sky,smoothstep(.72,.99,max(abs(P.x)/1.8,abs(P.z)/1.2))); o=vec4(col,1.);
  }`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog); gl.useProgram(prog);
  const u = Object.fromEntries(["vp", "rise", "now", "timed", "eye", "sun", "sky", "time", "day", "haze"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  [[0, 2, 0], [1, 1, 8], [2, 2, 12], [3, 1, 20]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 24, o); });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); gl.enable(gl.DEPTH_TEST); gl.uniform1f(u.timed, timed ? 1 : 0);

  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  const matrix = (eye, look, fov, asp, sx, sy) => { const f = unit(sub(look, eye)), r = unit(cross(f, [0, 1, 0])), up = cross(r, f), q = 1 / Math.tan(fov / 2), n = 0.05, z = 9; const v = [r[0], up[0], -f[0], 0, r[1], up[1], -f[1], 0, r[2], up[2], -f[2], 0, -dot(r, eye), -dot(up, eye), dot(f, eye), 1], p = [q / asp, 0, 0, 0, 0, q, 0, 0, -sx, -sy, (z + n) / (n - z), -1, 0, 0, (2 * z * n) / (n - z), 0], m = new Float32Array(16); for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) for (let k = 0; k < 4; k++) m[c * 4 + w] += p[k * 4 + w] * v[c * 4 + k]; return m; };
  const heightAt = (x, z) => { const u = (x / W + 0.5) * (NX - 1), v = (z / D + 0.5) * (NZ - 1), i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= NX - 1 || j >= NZ - 1) return 0; const f = u - i, g = v - j, k = j * NX + i; return Math.max(0, (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + NX] * (1 - f) + H[k + NX + 1] * f) * g); };

  let goal = view, cam = { ...view }, w = 0, h = 0, now = timed ? 0 : 1, born = 0, light = [...sun], toLight = [...sun], vp = null, eye = [0, 1, 1];
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  const api = {
    /** Fly to a view. */
    to(v) { goal = v; wake(); }, jump(v) { goal = v; cam = { ...v }; wake(); }, set now(v) { now = v; wake(); }, get now() { return now; }, sun(v) { toLight = v; wake(); }, heightAt,
    /** Where a place on the land is in the picture. */
    at(x, y, z) { const q = vp[3] * x + vp[7] * y + vp[11] * z + vp[15]; return [((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / q * 0.5 + 0.5) * w, (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / q * 0.5) * h]; },
    hidden(x, y, z) { for (let k = 3; k < 30; k++) { const f = k / 36, a = x + (eye[0] - x) * f, b = z + (eye[2] - z) * f; if (heightAt(a, b) > y + 0.016 + (eye[1] - y) * f) return true; } return false; },
    get w() { return w; }, get h() { return h; }, get rise() { return rise; }, wake: () => wake(),
  };
  let rise = calm ? 1 : 0;
  const draw = (t) => {
    if (!w) return; if (!born) born = t; rise = calm ? 1 : clamp((t - born) / 2200); const k = calm ? 1 : 0.055; for (const n in goal) cam[n] += (goal[n] - cam[n]) * k; for (let i = 0; i < 3; i++) light[i] += (toLight[i] - light[i]) * k;
    mouse.sx += (mouse.x - mouse.sx) * 0.06; mouse.sy += (mouse.y - mouse.sy) * 0.06; const a = cam.a + (calm ? 0 : Math.sin(t / 9000) * 0.05) + mouse.sx * 0.08, e = cam.e - mouse.sy * 0.035, look = [cam.x, cam.y, cam.z], asp = w / h, d = cam.d * (asp < 1.5 && w > 860 ? 1.5 / asp : 1);
    eye = [look[0] + Math.sin(a) * Math.cos(e) * d, look[1] + Math.sin(e) * d, look[2] + Math.cos(a) * Math.cos(e) * d]; vp = matrix(eye, look, cam.fov ?? 0.7, asp, cam.sx, cam.sy);
    const day = isDay() ? 1 : 0, sky = day ? [0.949, 0.969, 0.969] : [0.027, 0.071, 0.086]; gl.clearColor(...sky, 1); gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(u.vp, false, vp); gl.uniform1f(u.rise, rise); gl.uniform1f(u.now, now); gl.uniform3fv(u.eye, eye); gl.uniform3fv(u.sun, light); gl.uniform3fv(u.sky, sky); gl.uniform1f(u.time, t / 1000); gl.uniform1f(u.day, day); gl.uniform1f(u.haze, cam.haze ?? 1);
    gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0); onFrame?.(api, t);
  };
  const size = () => { w = canvas.clientWidth; h = canvas.clientHeight; const s = Math.min(devicePixelRatio || 1, 1.75); canvas.width = Math.round(w * s); canvas.height = Math.round(h * s); requestAnimationFrame(draw); };
  const wake = loop(canvas, (t) => { draw(t); return calm ? false : undefined; });
  new ResizeObserver(size).observe(canvas); addEventListener("themechange", () => requestAnimationFrame(draw));
  addEventListener("pointermove", (e) => { if (e.pointerType === "touch" || calm) return; mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = e.clientY / innerHeight * 2 - 1; });
  return api;
}
