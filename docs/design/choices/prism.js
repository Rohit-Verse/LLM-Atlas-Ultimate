/* The light of design 3: a white beam goes into a glass sphere and leaves it as one ray for each model.
   Drawn by the graphics card from a handful of points, so it follows any layout. */
function Prism(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return null;
  const MOST = 9;
  const vs = `#version 300 es
  void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0.,1.); }`;
  const fs = `#version 300 es
  precision highp float; out vec4 o;
  uniform vec2 size, src, orb, ends[${MOST}]; uniform float r, time, power, on[${MOST}], s; uniform int n;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ float a=.5, v=0.; for(int i=0;i<4;i++){ v+=a*noise(p); p=p*2.03+7.1; a*=.5; } return v; }
  // A spectrum with even brightness, red to violet.
  vec3 hue(float t){ vec3 c=vec3(1.,.27,.22); c=mix(c,vec3(1.,.55,.14),smoothstep(.0,.17,t)); c=mix(c,vec3(1.,.84,.28),smoothstep(.15,.32,t)); c=mix(c,vec3(.28,.88,.5),smoothstep(.32,.5,t)); c=mix(c,vec3(.16,.76,.95),smoothstep(.5,.66,t)); c=mix(c,vec3(.34,.46,1.),smoothstep(.66,.83,t)); return mix(c,vec3(.72,.38,1.),smoothstep(.83,1.,t)); }
  // Distance to a line and how far along it: x, y.
  vec2 seg(vec2 p, vec2 a, vec2 b){ vec2 d=b-a, q=p-a; float h=clamp(dot(q,d)/dot(d,d),0.,1.); return vec2(length(q-d*h),h); }
  void main(){
    vec2 p = vec2(gl_FragCoord.x, size.y-gl_FragCoord.y); vec3 c = vec3(.021,.021,.028);
    float smoke = fbm(p/(190.*s)+vec2(time*.03,-time*.02)); float dust = .62+.76*smoke;
    vec2 a = seg(p, src, orb); float pulse = .82+.18*sin(a.y*9.-time*2.6);
    float beam = (exp(-a.x*a.x/(3.2*s*s))*1.05 + .13*exp(-a.x/(15.*s)) + .032*exp(-a.x/(90.*s)))*smoothstep(0.,.06,a.y+.03);
    c += vec3(1.,.985,.96)*beam*pulse*dust*(.7+.6*power);
    float m = length(p-orb);
    for(int i=0;i<n;i++){
      vec2 e = seg(p, orb, ends[i]); float t = n>1 ? float(i)/float(n-1) : .5; vec3 h = hue(t);
      float len = length(ends[i]-orb), w = (1.5+e.y*3.4)*s;
      float go = .8+.2*sin(e.y*7.-time*2.2+float(i)*1.7);
      float ray = exp(-e.x*e.x/(w*w))*(1.-.45*e.y) + .15*exp(-e.x/((9.+e.y*22.)*s)) + .028*exp(-e.x/(70.*s));
      float up = .5+on[i]*.85; c += h*ray*go*dust*up*(1.15+.6*power)*smoothstep(r*.5,r*1.15,m);
    }
    // The glass: colours turn slowly inside, the edge catches the light.
    if(m < r*1.02){
      vec2 q=(p-orb)/r; float z=sqrt(max(0.,1.-dot(q,q))); vec3 N=vec3(q,z); vec2 bend = q*(1.-z*.72);
      float swirl = fbm(bend*2.3+vec2(time*.09,time*.06)+fbm(bend*3.1-time*.07)*1.5);
      vec3 inside = hue(clamp(.5+bend.y*.52+(swirl-.5)*.9,0.,1.))*(.16+.8*pow(swirl,1.6));
      vec2 inD = normalize(orb-src); float across = dot(q, vec2(-inD.y,inD.x)); float along = dot(q,inD);
      inside += vec3(1.)*exp(-across*across*(90.+60.*along))*smoothstep(.55,-1.,along)*.95;
      float edge = pow(1.-z,2.6); vec3 g = inside*(1.-edge*.4) + vec3(.8,.9,1.)*edge*.42 + hue(clamp(.5+q.y*.5,0.,1.))*edge*.75;
      g += vec3(1.)*pow(max(dot(N,normalize(vec3(-.45,-.62,.64))),0.),70.)*.95; g += vec3(.6,.7,1.)*pow(max(dot(N,normalize(vec3(.5,.7,.5))),0.),22.)*.16;
      c = mix(c, g, smoothstep(1.02,.985,m/r));
    }
    c += hue(clamp(.5+(p.y-orb.y)/(r*5.),0.,1.))*.10*exp(-max(m-r,0.)/(r*1.1))*step(r,m);
    c = 1.-exp(-c*1.42); c += (hash(p+fract(time))-.5)/190.; o = vec4(c,1.);
  }`;
  const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const g = gl.createProgram(); gl.attachShader(g, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(g, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(g);
  if (!gl.getProgramParameter(g, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(g));
  gl.useProgram(g); const u = Object.fromEntries(["size", "src", "orb", "ends", "r", "time", "power", "on", "s", "n"].map((k) => [k, gl.getUniformLocation(g, k)]));
  let at = null, hot = -1, power = 0, want = 0, frame = 0, seen = true, last = 0, sum = 0, count = 0, slow = false; const lit = new Float32Array(MOST), lag = { x: 0, y: 0, tx: 0, ty: 0 };
  const wake = () => { if (!frame && seen && at) frame = requestAnimationFrame(draw); };
  function draw(now) {
    frame = 0; if (!at || !canvas.clientWidth) return; const dt = now - last; last = now; if (++count > 6 && count < 46) { sum += dt; if (count === 45 && sum / 39 > 45) slow = true; }
    const k = Math.min(devicePixelRatio || 1, 1.5), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    power += (want - power) * 0.07; want *= 0.985; lag.x += (lag.tx - lag.x) * 0.05; lag.y += (lag.ty - lag.y) * 0.05; let still = true;
    for (let i = 0; i < MOST; i++) { const to = i === hot ? 1 : hot >= 0 ? -0.35 : 0; if (Math.abs(to - lit[i]) > 0.01) still = false; lit[i] += (to - lit[i]) * 0.12; }
    const flat = new Float32Array(MOST * 2); at.ends.forEach((e, i) => flat.set([e[0] * k, e[1] * k], i * 2));
    gl.uniform2f(u.size, w, h); gl.uniform2f(u.src, at.src[0] * k, at.src[1] * k); gl.uniform2f(u.orb, (at.orb[0] + lag.x * 12) * k, (at.orb[1] + lag.y * 12) * k); gl.uniform2fv(u.ends, flat); gl.uniform1f(u.r, at.r * k); gl.uniform1f(u.time, now / 1000); gl.uniform1f(u.power, power); gl.uniform1fv(u.on, lit); gl.uniform1f(u.s, k); gl.uniform1i(u.n, at.ends.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3); if ((!calm && !slow) || !still || count < 3) wake();
  }
  addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; lag.tx = (e.clientX / innerWidth) * 2 - 1; lag.ty = (e.clientY / innerHeight) * 2 - 1; });
  const eye = new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }); eye.observe(canvas);
  return { set(x) { at = x; wake(); }, light(i) { hot = i; wake(); }, more() { want = Math.min(1.4, want + 0.35); wake(); } };
}
