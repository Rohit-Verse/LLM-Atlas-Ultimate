frame(2);
const narrow = matchMedia("(max-width:860px)");
/** A path up the front of a mountain, in bends, with resting places on it. */
const trail = (m, bends = 2.3, wide = 0.78) => (s) => { const r = m.w * 1.75 * Math.pow(1 - s, 0.85), a = wide * Math.sin(s * Math.PI * bends + 0.4) * (1 - s * 0.35); return [m.x + Math.sin(a) * r, m.z + Math.cos(a) * r]; };
function drawTrail(land, g, path, upto, alpha = 1) {
  const n = 110; g.lineWidth = 2.5; g.lineCap = g.lineJoin = "round"; let open = false; g.beginPath();
  for (let i = 0; i <= n * upto; i++) { const [x, z] = path(i / n), y = land.heightAt(x, z) + 0.008; if (land.hidden(x, y, z)) { open = false; continue; } const [a, b] = land.at(x, y, z); open ? g.lineTo(a, b) : g.moveTo(a, b); open = true; }
  g.globalAlpha = alpha; g.strokeStyle = isDay() ? "#0a1d22" : "#fff"; g.stroke(); g.globalAlpha = 1;
}
const over = (cv, land) => { const s = Math.min(2, devicePixelRatio), g = cv.getContext("2d"); if (cv.width !== Math.round(land.w * s) || cv.height !== Math.round(land.h * s)) { cv.width = Math.round(land.w * s); cv.height = Math.round(land.h * s); } g.setTransform(s, 0, 0, s, 0, 0); g.clearRect(0, 0, land.w, land.h); return g; };
const put = (el, [x, y]) => (el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`);
const tag = (box, text, cls = "") => { const b = document.createElement("button"); b.type = "button"; b.className = `tag ${cls}`; b.innerHTML = `<i></i><span>${text}</span>`; b.tabIndex = -1; box.append(b); return b; };

/* ---- The flight over three summits ---- */
const TOPS = [
  { t: "Learn", p: "Understand AI by moving it, not by memorising it.", x: -1.02, z: 0.2, h: 0.5, w: 0.25, camps: [
    ["book-open", "32 lessons, from first word to final project", "Nine parts, from what a token is to running AI for real customers."],
    ["hand", "Drawings that answer to your hand", "Turn up the temperature, stretch the memory, watch the model change its mind."],
    ["target", "Practice that tells you why", "Write a prompt or a design, and get a mark with reasons for every point."],
    ["graduation-cap", "A certificate others can check", "Finish the course and share proof of it. From Starter on."]] },
  { t: "Research", p: "Find the right model, and the facts behind it.", x: 0.02, z: -0.22, h: 0.68, w: 0.28, camps: [
    ["map", `${MODELS.length} rated models on one map`, "Score, price and size of each, looked up again every day."],
    ["git-compare-arrows", "One question, up to six answers", "See them side by side, then have the best parts put together."],
    ["newspaper", "The news from its source", "Stories from the makers themselves, checked and sorted through the day."],
    ["quote", "Deep research with cited reports", "Atlas plans, reads and writes, and every claim leads to its source. On Pro."]] },
  { t: "Develop", p: "Describe it. Code builds it, opens it and tries it.", x: 1.02, z: 0.16, h: 0.58, w: 0.25, camps: [
    ["code-xml", "From a sentence to a working app", "Browser, terminal and changes sit beside the conversation."],
    ["file-spreadsheet", "Finished files, not drafts", "Excel, Word, PDF and PowerPoint, opened again and checked before you get them."],
    ["workflow", "Steps that run on their own", "Join models and tools into a flow, and run it whenever you need it."],
    ["users", "A list of tasks, and helpers to share it", "Code works through the list while helpers do parts side by side. On Pro."]] },
];
{
  const words = $(".words"), skip = $(".skip"), box = $("#t1"), pin = $(".fly");
  words.innerHTML = `<div data-on><h2>Learn, research and build with AI in one place</h2><p class="lead">Three summits, one path, and every feature is a stop on the way up.</p></div>` + TOPS.map((m, i) => `<div><h3>${m.t}</h3><p class="lead">${m.p}</p><div class="camps">${m.camps.map(([n, t, p], k) => `<button type="button" aria-expanded="${!k}" data-m="${i}" data-k="${k}">${icon(n)}<b>${t}</b><span class="in"><span>${p}</span></span></button>`).join("")}</div></div>`).join("");
  skip.innerHTML = TOPS.map((m) => `<button type="button" class="chip" aria-pressed="false">${m.t}</button>`).join("");
  const S = [0.2, 0.47, 0.73, 1], picked = [0, 0, 0], grown = [0, 0, 0]; let on = -1;
  TOPS.forEach((m, i) => { m.path = trail(m); m.big = tag(box, m.t, "big"); m.big.onclick = () => fly(i); m.dots = m.camps.map((c, k) => { const b = tag(box, c[1], "small"); b.onclick = () => choose(i, k); return b; }); });
  const views = () => { const n = narrow.matches; const far = n ? { a: -1.08, e: 0.46, d: 4.7, x: 0, y: 0.18, z: 0, fov: 0.72, sx: 0, sy: -0.2, haze: 2.3 } : { a: -0.1, e: 0.33, d: 2.72, x: 0.08, y: 0.16, z: 0, fov: 0.72, sx: 0.04, sy: -0.4, haze: 1.5 }; return [far, ...TOPS.map((m, i) => ({ a: [-0.12, 0.1, 0.16][i], e: 0.36, d: n ? 2.15 : 1.5, x: m.x, y: m.h * (n ? 0.42 : 0.46), z: m.z, fov: 0.72, sx: n ? 0 : 0.36, sy: n ? [0.3, 0.12, 0.2][i] : 0.02, haze: 1 }))]; };
  const choose = (i, k) => { picked[i] = k; $$(`[data-m="${i}"]`, words).forEach((b, n) => b.setAttribute("aria-expanded", n === k)); land?.wake(); };
  $$(".camps button", words).forEach((b) => (b.onclick = () => choose(+b.dataset.m, +b.dataset.k)));
  const room = () => pin.offsetHeight - innerHeight, fly = (i) => scrollTo({ top: pin.offsetTop - 72 + room() * [0.34, 0.62, 0.92][i], behavior: calm ? "auto" : "smooth" });
  $$(".chip", skip).forEach((b, i) => (b.onclick = () => fly(i)));
  const land = Land($("#c1"), { peaks: [...TOPS, { x: -0.5, z: -0.62, h: 0.26, w: 0.2 }, { x: 0.62, z: -0.66, h: 0.3, w: 0.2 }, { x: -1.35, z: -0.55, h: 0.2, w: 0.16 }, { x: 1.42, z: -0.42, h: 0.22, w: 0.16 }], view: views()[0], rough: 0.9, onFrame(land) {
    const p = clamp((72 - pin.getBoundingClientRect().top) / room()), stop = p < 0.18 ? 0 : p < 0.48 ? 1 : p < 0.76 ? 2 : 3; land.to(views()[stop]);
    if (stop !== on) { on = stop; pin.toggleAttribute("data-in", stop > 0); $$(":scope > div", words).forEach((d, i) => { d.toggleAttribute("data-on", i === stop); d.inert = i !== stop; }); $$(".chip", skip).forEach((c, i) => c.setAttribute("aria-pressed", i === stop - 1)); }
    // The place reached moves up the path as one scrolls.
    const part = stop ? clamp((p - [0, 0.18, 0.48, 0.76][stop]) / [0, 0.26, 0.24, 0.2][stop]) : 0;
    const g = over($("#o1"), land);
    TOPS.forEach((m, i) => {
      const here = stop === i + 1; grown[i] += ((here ? 1 : stop === 0 ? 0 : grown[i]) - grown[i]) * (calm ? 1 : 0.045); if (grown[i] > 0.01 && (here || narrow.matches === false)) drawTrail(land, g, m.path, grown[i], here ? 0.95 : 0.35);
      const y = land.heightAt(m.x, m.z); put(m.big, land.at(m.x, y + 0.02, m.z)); m.big.toggleAttribute("data-on", stop === 0 && land.rise > 0.8);
      if (here) { const k = Math.min(3, Math.floor(part * 4)); if (m.last !== k) { m.last = k; choose(i, k); } }
      const floor = here && narrow.matches ? words.children[i + 1].offsetTop - 18 : 1e9; m.dots.forEach((d, k) => { const [x, z] = m.path(Math.min(0.985, S[k])), up = land.heightAt(x, z) + 0.01; const q = land.at(x, up, z); put(d, q); d.toggleAttribute("data-on", here && q[1] < floor && grown[i] > S[k] - 0.12); d.toggleAttribute("data-hot", picked[i] === k); });
    });
  } });
  if (!land) $(".sky").insertAdjacentHTML("afterbegin", contours(3, 12, 1440, 900));
}

/* ---- The models rise on the day they came out ---- */
{
  const lp = MODELS.map((m) => Math.log10(m.price)), t0 = Date.parse("2026-08-20"), t1 = Date.parse("2026-12-28"), [p0, p1] = [Math.min(...lp), Math.max(...lp)];
  const peaks = MODELS.map((m, i) => { const s = m.score / 65, a = i * 2.4, r = 0.035 + (i % 5) * 0.016, t = (Date.parse(m.date) - t0) / (t1 - t0); return { m, t, x: ((lp[i] - p0) / (p1 - p0) - 0.5) * 2.88 + Math.cos(a) * r, z: (t - 0.5) * 1.58 + Math.sin(a) * r, h: 0.1 + Math.pow(s, 1.7) * 0.62, w: 0.09 + s * 0.085 }; });
  const box = $("#t2"), play = $("#play"), range = $("#when"), out = $(".bar output"), said = $(".now"); peaks.forEach((p) => { p.tag = tag(box, p.m.name); }); let going = false, last = "";
  const label = () => { play.innerHTML = icon(going ? "pause" : "play"); play.setAttribute("aria-label", going ? "Pause" : "Play"); };
  const show = () => { out.textContent = day(t0 + land.now * (t1 - t0)); range.value = land.now * 1000; fill(range); const up = peaks.filter((p) => p.t <= land.now), f = best(up.map((p) => p.m))[0], text = f ? `${up.length} rated models. ${f.name} stands highest, with ${f.score}.` : "The sea is still empty."; if (text !== last) said.textContent = last = text; };
  let was = 0;
  const land = Land($("#c2"), { peaks, timed: true, rough: 1, view: { a: -0.16, e: 0.46, d: narrow.matches ? 4.1 : 2.75, haze: narrow.matches ? 1.9 : 1.15, x: narrow.matches ? 0.35 : 0.28, y: 0.1, z: 0.05, fov: 0.72, sx: 0, sy: narrow.matches ? 0.05 : -0.06 }, onFrame(land, now) {
    if (going) { land._t = Math.min(1, land.now + Math.min(50, now - was) / 15000); land.now = land._t; show(); if (land.now >= 1) { going = false; label(); } } was = now;
    const taken = [], most = land.w < 640 ? 4 : 9; let n = 0;
    const order = peaks.filter((p) => p.t < land.now - 0.02).sort((a, b) => (land.now - b.t < 0.07) - (land.now - a.t < 0.07) || b.m.score - a.m.score), named = new Set();
    for (const p of order) { if (n >= most) break; const y = Math.max(0, land.heightAt(p.x, p.z)) + 0.012, [x, v] = land.at(p.x, y, p.z), half = p.m.name.length * 3.6 + 10; if (x < half + 6 || x > land.w - half - 6 || v < 84 || v > land.h - 110 || land.hidden(p.x, y, p.z)) continue; const b = [x - half, v - 42, x + half, v - 10]; if (taken.some((o) => o[0] < b[2] && o[2] > b[0] && o[1] < b[3] && o[3] > b[1])) continue; taken.push(b); named.add(p); n++; put(p.tag, [x, v]); }
    for (const p of peaks) { p.tag.toggleAttribute("data-on", named.has(p)); p.tag.toggleAttribute("data-hot", named.has(p) && going && land.now - p.t < 0.07); }
  } });
  if (land) {
    const start = () => { if (land.now >= 1) land.now = 0; going = true; label(); land.wake(); };
    play.onclick = () => { if (going) { going = false; label(); } else start(); }; range.oninput = () => { going = false; label(); land.now = range.value / 1000; show(); };
    label(); if (calm) { land.now = 1; show(); } else { show(); once($(".time"), start, 0.45); }
  } else $(".time").hidden = true;
}

/* ---- Stories one behind the other ---- */
{
  const deck = $(".deck"), list = NEWS.slice(0, 7); deck.innerHTML = list.map((s, i) => `<article class="card">${picture(s, i)}<div><h3>${s.title}</h3><p class="small mute" style="margin-top:.35rem">${s.source}, ${day(Date.parse(s.date))}</p></div></article>`).join("");
  const cards = $$(".card", deck); let at = 0, pull = 0;
  const lay = () => cards.forEach((c, i) => { const d = i - at + pull, side = deck.clientWidth < 640 ? 46 : Math.min(290, deck.clientWidth * 0.2), left = deck.clientWidth < 640 ? -10 : -deck.clientWidth * 0.15, a = Math.abs(d); c.style.transform = d < 0 ? `translate3d(${left + d * (deck.clientWidth * 0.62)}px,0,${d * 60}px) rotateY(${clamp(-d * 26, 0, 40)}deg)` : `translate3d(${left + d * side}px,${-d * 10}px,${-d * 190}px) rotateY(${-Math.min(d * 7, 18)}deg)`; c.style.opacity = d < -1.2 || d > 4.6 ? 0 : 1; c.style.zIndex = 20 - Math.round(a); c.style.setProperty("--dim", d > 0 ? Math.min(0.72, d * 0.22) : Math.min(0.6, a * 0.4)); c.setAttribute("aria-hidden", i !== at); });
  const go = (n) => { at = clamp(n, 0, list.length - 1); pull = 0; lay(); $("#prev").disabled = at === 0; $("#next").disabled = at === list.length - 1; $("#prev").style.opacity = at ? 1 : 0.4; $("#next").style.opacity = at < list.length - 1 ? 1 : 0.4; };
  $("#prev").innerHTML = icon("chevron-left"); $("#next").innerHTML = icon("chevron-right"); $("#prev").onclick = () => go(at - 1); $("#next").onclick = () => go(at + 1);
  deck.onkeydown = (e) => { if (e.key === "ArrowRight") go(at + 1); if (e.key === "ArrowLeft") go(at - 1); };
  let x0 = 0, moved = 0; deck.onpointerdown = (e) => { x0 = e.clientX; moved = 0; deck.setPointerCapture(e.pointerId); cards.forEach((c) => (c.style.transitionDuration = "0s")); deck.onpointermove = (m) => { moved = m.clientX - x0; pull = clamp(moved / 420, -1, 1); lay(); }; };
  deck.onpointerup = deck.onpointercancel = (e) => { deck.onpointermove = null; cards.forEach((c) => (c.style.transitionDuration = "")); if (e.type === "pointerup" && Math.abs(moved) < 6) { const c = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.classList?.contains("card")); return go(c ? cards.indexOf(c) : at); } go(moved < -60 ? at + 1 : moved > 60 ? at - 1 : at); };
  $("#about").onclick = () => { const t = $(".plan textarea"); t.value = `Explain this simply: ${list[at].title}`; $("#plans").scrollIntoView({ behavior: calm ? "auto" : "smooth" }); t.focus({ preventScroll: true }); };
  new ResizeObserver(lay).observe(deck); go(0);
}

/* ---- Four camps on one mountain: the plans ---- */
{
  const m = { x: 0, z: 0, h: 0.72, w: 0.42 }, path = trail(m, 2.6, 0.7), S = [0.16, 0.44, 0.74, 0.985], suns = [[-0.9, 0.24, 0.5], [-0.8, 0.4, 0.2], [-0.72, 0.62, -0.1], [-0.4, 0.95, 0.1]]; let at = 2, inr = false, grown = 0;
  const plan = $(".plan"), box = $("#t3"), tags = PLANS.map((p, i) => { const b = tag(box, p.id); b.onclick = () => go(i); return b; });
  plan.innerHTML = `<h2>Start free. Climb when you need to.</h2><div class="sheet"><div class="row" role="group" aria-label="Plan">${PLANS.map((p) => `<button type="button" class="chip" aria-pressed="false">${p.id}</button>`).join("")}</div><div class="cost"><b class="tn"></b><span class="mute">a month</span></div><p class="mute" id="line"></p><ul class="adds"></ul><div class="row"><button type="button" class="btn go"></button><button type="button" class="btn" id="cur"></button></div></div>${askBox()}`;
  const say = (n) => (inr ? "₹" : "$") + Math.round(n).toLocaleString("en-IN");
  const go = (i) => { at = i; const p = PLANS[i]; $$(".chip", plan).forEach((c, k) => c.setAttribute("aria-pressed", k === i)); roll($(".cost b", plan), inr ? p.inr : p.usd, say); $("#line").textContent = p.line; const ul = $(".adds", plan); ul.innerHTML = (i ? `<li>${icon("check")}<span>Everything in ${PLANS[i - 1].id}</span></li>` : "") + p.adds.map(([n, t]) => `<li>${icon(n)}<span>${t}</span></li>`).join(""); if (!calm) [...ul.children].forEach((l, k) => l.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: k * 45, fill: "backwards", easing: "cubic-bezier(.2,.9,.3,1)" })); $(".btn.go", plan).textContent = i ? `Choose ${p.id}` : "Start free"; $("#cur").textContent = inr ? "Show in dollars" : "Show in rupees"; land?.sun(suns[i]); land?.to(view()); };
  const view = () => narrow.matches ? { a: 0.1, e: 0.3, d: 2.9, x: 0, y: 0.3, z: 0, fov: 0.72, sx: 0, sy: 0.56 } : { a: 0.1 + at * 0.07, e: 0.26 + at * 0.05, d: 2.05 - at * 0.05, x: 0, y: 0.26 + at * 0.035, z: 0, fov: 0.72, sx: -0.42, sy: 0 };
  const land = Land($("#c3"), { peaks: [m, { x: -0.95, z: -0.5, h: 0.34, w: 0.26 }, { x: 0.95, z: -0.6, h: 0.3, w: 0.26 }, { x: -1.3, z: 0.35, h: 0.18, w: 0.2 }], rough: 0.8, view: view(), onFrame(land) {
    grown += (S[at] - grown) * (calm ? 1 : 0.05); const g = over($("#o3"), land); drawTrail(land, g, path, 1, 0.28); drawTrail(land, g, path, grown, 1);
    tags.forEach((t, i) => { const [x, z] = path(S[i]); const q = land.at(x, land.heightAt(x, z) + 0.012, z); put(t, q); t.toggleAttribute("data-on", land.rise > 0.7 && (!narrow.matches || q[1] < plan.offsetTop - 14)); t.toggleAttribute("data-hot", i === at); });
  } });
  $$(".chip", plan).forEach((c, i) => (c.onclick = () => go(i))); $("#cur").onclick = () => { inr = !inr; $(".cost b", plan)._n = undefined; go(at); }; go(2); ideas(plan, ["Explain how AI reads my question", "Which open model is best under $1?", "Build a booking page for my studio"]);
}
