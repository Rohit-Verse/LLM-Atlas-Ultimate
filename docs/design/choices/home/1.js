frame(1);
/* ---- The words beside the stage, and above each part on small screens ---- */
const STEPS = [
  { t: "Learn", p: "A lesson shows how AI finds the right page for a question: close in meaning, not in spelling. Move the question and see.", go: "Open the course", also: [["graduation-cap", "32 lessons in nine parts"], ["target", "Practice with feedback on every answer"]] },
  { t: "Research", p: "Next, which model should answer? Set what 10,000 answers a month may cost, and Atlas names the strongest one.", go: "Compare models", also: [["git-compare-arrows", "Up to six answers side by side"], ["quote", "Reports with their sources, on Pro"]] },
  { t: "Develop", p: "Code writes the page, opens it and tries it. This one works: ask it something a customer would.", go: "Build one in Code", also: [["terminal", "Browser, terminal and changes in one window"], ["file-spreadsheet", "Excel, Word, PDF and PowerPoint files"]] },
];
$(".says").innerHTML = STEPS.map((s, i) => `<article ${i ? "" : "data-on"}><h3><button type="button">${s.t}</button></h3><div class="in"><div><p>${s.p}</p><ul class="also">${s.also.map(([n, t]) => `<li>${icon(n)}${t}</li>`).join("")}</ul><button type="button" class="btn">${s.go}</button></div></div></article>`).join("");
$$(".words-m").forEach((e, i) => (e.innerHTML = `<h3>${STEPS[i].t}</h3><p>${STEPS[i].p}</p>`));

/* ---- Learn ---- */
const DOCS = [
  ["Refunds", .2, .3, "Send it back within 30 days and the money is with you five days after it reaches us.", "refund money back return send broken unhappy"],
  ["Cancel an order", .34, .17, "Until it is packed, one press under Your orders cancels it. After that, send it back for free.", "cancel stop order changed mind"],
  ["Payment failed", .1, .52, "Your bank said no. Nothing was taken. Try again, or use another card.", "payment card failed bank pay declined"],
  ["Lost parcel", .58, .26, "No news for five days? Tell us, and a new one leaves the same day.", "lost parcel missing never arrived where package"],
  ["Delivery times", .76, .17, "Two to four days in India, seven to ten elsewhere.", "delivery deliver long days shipping arrive when ship"],
  ["Change address", .79, .4, "Under Your orders, as long as the parcel has not left.", "address change moved wrong house"],
  ["Warranty", .27, .62, "Frames are covered for five years, everything else for two.", "warranty guarantee years covered cracked"],
  ["Book a repair", .42, .8, "Pick a day on the workshop page. Most repairs are done the same day.", "repair fix workshop brakes chain puncture broken"],
  ["Size guide", .67, .72, "Measure your inside leg in centimetres and multiply by 0.67.", "size tall frame fit height big"],
  ["Gift cards", .1, .82, "They last three years and work online and in the shop.", "gift card voucher present"],
  ["Opening hours", .87, .64, "Every day from 10 to 7, Sundays until 4.", "open opening hours sunday closed time"],
];
{
  const box = $(".space"), pos = { x: .5, y: .46 }, touched = { on: false };
  box.innerHTML = `<svg class="ties" aria-hidden="true"></svg><span class="far">${contours(2, 9, 1100, 720)}</span>${DOCS.map((d) => `<span class="doc">${d[0]}</span>`).join("")}<button type="button" class="q" aria-label="The question. Drag it, or use the arrow keys">${icon("hand")}“I want my money back”</button>`;
  const tags = $$(".doc", box), q = $(".q", box), ties = $(".ties", box); let hot = [];
  const lines = DOCS.map(() => { const l = document.createElementNS("http://www.w3.org/2000/svg", "line"); l.setAttribute("stroke", "var(--go)"); l.setAttribute("stroke-width", "2"); l.setAttribute("stroke-linecap", "round"); l.style.transition = "opacity .25s"; ties.append(l); return l; });
  const far = $(".far", box), few = ["Warranty", "Change address", "Size guide"]; let W = 0, H = 0; const size = () => { W = box.clientWidth; H = box.clientHeight; tags.forEach((t, i) => { t.hidden = W < 520 && few.includes(DOCS[i][0]); t._w = t.offsetWidth; }); q._w = q.offsetWidth; draw(); };
  function draw() {
    const qx = clamp(pos.x * W, q._w / 2 + 10, W - q._w / 2 - 10), qy = clamp(pos.y * H, 30, H - 30); q.style.transform = `translate(${qx - q._w / 2}px,${qy - 22}px)`; far.style.transform = `translate(${qx}px,${qy}px)`;
    const pts = DOCS.map((d, i) => { let x = clamp(d[1] * W, tags[i]._w / 2 + 8, W - tags[i]._w / 2 - 8), y = d[2] * H; const dx = x - qx, dy = y - qy, near = Math.abs(dx) < (q._w + tags[i]._w) / 2 + 6 && Math.abs(dy) < 44; if (near) y = qy + (dy < 0 ? -46 : 46); return { i, x, y, far: Math.hypot((d[1] - pos.x) * 1.5, d[2] - pos.y) }; });
    const top = pts.filter((p) => !tags[p.i].hidden).sort((a, b) => a.far - b.far).slice(0, 3).map((p) => p.i);
    for (const p of pts) { const on = top.includes(p.i); tags[p.i].style.transform = `translate(${p.x - tags[p.i]._w / 2}px,${p.y - 16}px)`; tags[p.i].toggleAttribute("data-near", on); const l = lines[p.i]; l.setAttribute("x1", qx); l.setAttribute("y1", qy); l.setAttribute("x2", p.x); l.setAttribute("y2", p.y); l.style.opacity = on ? 1 : 0; }
    if (top.join() !== hot.join()) { hot = top; $("#near").innerHTML = `The model gets these three pages to answer from: <b>${top.map((i) => DOCS[i][0]).join(", ")}</b>.<br><span class="mute">Everything near each other here means something alike.</span>`; }
  }
  const at = (e) => { const r = box.getBoundingClientRect(); pos.x = clamp((e.clientX - r.x) / r.width, .04, .96); pos.y = clamp((e.clientY - r.y) / r.height, .06, .94); draw(); };
  q.onpointerdown = (e) => { touched.on = true; q.setPointerCapture(e.pointerId); q.onpointermove = at; }; q.onpointerup = q.onpointercancel = () => (q.onpointermove = null);
  q.onkeydown = (e) => { const m = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.06], ArrowDown: [0, .06] }[e.key]; if (m) { e.preventDefault(); touched.on = true; pos.x = clamp(pos.x + m[0], .04, .96); pos.y = clamp(pos.y + m[1], .06, .94); draw(); } };
  new ResizeObserver(size).observe(box); document.fonts?.ready.then(size);
  // It finds its own way once, to show that it moves.
  once(box, () => { const t0 = performance.now(), a = { ...pos }; if (calm) { pos.x = .22; pos.y = .35; return draw(); } const f = (t) => { if (touched.on) return; const k = clamp((t - t0) / 1800), s = k * k * (3 - 2 * k); pos.x = mix(a.x, .22, s) + Math.sin(s * Math.PI) * .1; pos.y = mix(a.y, .35, s) - Math.sin(s * Math.PI) * .12; draw(); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }, .6);
}

/* ---- Research ---- */
const ANSWERS = 10000, TOKENS = 1250, bill = (m) => m.price * ANSWERS * TOKENS / 1e6; // 900 tokens in, 350 out
let chosen = null;
{
  const box = $(".plot"), list = MODELS.map((m) => ({ ...m, bill: bill(m) })), lo = Math.log10(.35), hi = Math.log10(260); let limit = 25, W = 0, H = 0;
  const X = (b) => 46 + (Math.log10(b) - lo) / (hi - lo) * (W - 76), Y = (s) => H - 46 - (s / 72) * (H - 120), back = (x) => 10 ** (lo + (x - 46) / (W - 76) * (hi - lo));
  box.innerHTML = `<svg role="img" aria-label="Rated models by score and monthly cost"></svg><button type="button" class="limit" role="slider" aria-label="Most a month may cost" aria-valuemin="1" aria-valuemax="250"><span class="tn"></span></button>`;
  const svg = $("svg", box), bar = $(".limit", box);
  function build() { W = box.clientWidth; H = box.clientHeight; if (!W) return; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = [20, 40, 60].map((s) => `<path d="M40 ${Y(s)}H${W - 20}" stroke="var(--line)"/><text x="14" y="${Y(s) + 4}">${s}</text>`).join("") + [1, 10, 100].map((b) => `<text x="${X(b)}" y="${H - 16}" text-anchor="middle">$${b}</text>`).join("") + `<path class="ring" fill="none" stroke="var(--go)" stroke-width="2"/>` + list.map((m) => `<circle class="dot" cx="${X(m.bill)}" cy="${Y(m.score)}" r="6" fill="${m.open ? "var(--teal)" : "var(--soft)"}" stroke="var(--s1)" stroke-width="2"/>`).join("") + `<circle class="hit" r="13" fill="none" stroke="var(--go)" stroke-width="2.5" style="transition:transform .45s var(--ease)"/><text class="nm" style="transition:transform .45s var(--ease)"></text>`; draw(); }
  function draw() {
    const dots = $$(".dot", svg); if (!dots.length) return; list.forEach((m, i) => (dots[i].style.opacity = m.bill <= limit ? 1 : .2));
    chosen = best(list.filter((m) => m.bill <= limit))[0]; const x = X(limit); bar.style.left = `${x}px`; $("span", bar).textContent = `${usd(Math.round(limit))} a month`; $("span", bar).style.left = `${clamp(x, 70, W - 70) - x + 22}px`; bar.setAttribute("aria-valuenow", Math.round(limit)); bar.setAttribute("aria-valuetext", `${Math.round(limit)} dollars a month, best is ${chosen?.name}`);
    if (chosen) { const cx = X(chosen.bill), cy = Y(chosen.score); $(".hit", svg).style.transform = `translate(${cx}px,${cy}px)`; const n = $(".nm", svg); n.textContent = chosen.name; const wide = n.getComputedTextLength(); const left = cx - wide - 22; n.style.transform = `translate(${Math.max(44, left)}px,${cy + (left < 44 ? -24 : 5)}px)`; }
    $("#pickd").innerHTML = chosen ? `<span style="display:flex;gap:.7rem;align-items:center">${mark(chosen.maker, 26)}<span><b>${chosen.name}</b> is the strongest for that: score ${chosen.score}, about ${usd(chosen.bill)} a month.</span></span><span class="mute">Teal dots are open models. Up is stronger, right costs more.</span>` : "No rated model costs that little."; helper();
  }
  const move = (e) => { limit = clamp(back(e.clientX - box.getBoundingClientRect().x), 1, 250); draw(); };
  bar.onpointerdown = (e) => { bar._t = 1; bar.setPointerCapture(e.pointerId); bar.onpointermove = move; }; bar.onpointerup = bar.onpointercancel = () => (bar.onpointermove = null);
  bar.onkeydown = (e) => { const k = { ArrowLeft: .85, ArrowDown: .85, ArrowRight: 1.18, ArrowUp: 1.18 }[e.key]; if (k) { e.preventDefault(); bar._t = 1; limit = clamp(limit * k, 1, 250); draw(); } };
  svg.addEventListener("click", move); new ResizeObserver(build).observe(box); addEventListener("themechange", build);
  once(box, () => { if (calm) return; const t0 = performance.now(), f = (t) => { if (bar._t) return; const k = clamp((t - t0) / 2000); limit = 10 ** mix(Math.log10(230), Math.log10(25), ease(k)); draw(); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }, .7);
}

/* ---- Develop: the lines are the ones that run beside them ---- */
const CODE = ["<em>// The page a question is closest to</em>", "<u>function</u> find(question) {", "  <u>const</u> words = question", "    .toLowerCase()", "    .match(/[a-z]+/g) ?? [];", "  <u>return</u> pages", "    .map(p => ({ ...p,", "      close: words.filter(w =>", "        p.about.includes(w)).length }))", "    .sort((a, b) => b.close - a.close)[<i>0</i>];", "}", "", "form.onsubmit = e => {", "  e.preventDefault();", "  <u>const</u> page = find(input.value);", "  show(page.close ? page.text", "    : <i>\"Let me ask a person.\"</i>, page);", "};"];
$(".codes").innerHTML = CODE.map((l) => `<span>${l || " "}</span>`).join("");
{ const h = $(".help"); h.innerHTML = `<h4>How can we help?</h4><form><input aria-label="Your question" placeholder="Ask about your order"><button class="b">Ask</button></form><div class="row">${["My parcel never arrived", "Are you open on Sunday?", "My chain is broken"].map((t) => `<button type="button" class="c">${t}</button>`).join("")}</div><div class="ans" aria-live="polite"></div><div class="pages">${DOCS.slice(0, 8).map((d, i) => `<button type="button" data-i="${i}">${d[0]}</button>`).join("")}</div>`;
  const input = $("input", h), out = $(".ans", h); let page = DOCS[0];
  const find = (s) => { const w = s.toLowerCase().match(/[a-z]+/g) ?? []; return DOCS.map((d) => ({ d, close: w.filter((x) => x.length > 3 && (d[4].includes(x) || d[0].toLowerCase().includes(x))).length })).sort((a, b) => b.close - a.close)[0]; };
  window.helper = () => { out.innerHTML = page ? `<p>${page[3]}</p><p>From the page “${page[0]}”${chosen ? `. In the finished app, ${chosen.name} would word it.` : ""}</p>` : `<p>I do not know that one, so I will ask a person.</p><p>None of the eleven help pages is about it.</p>`; };
  const ask = (s) => { const f = find(s); page = f.close ? f.d : null; helper(); if (!calm) out.animate([{ opacity: .2, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1)" }); };
  $$(".pages button", h).forEach((b) => (b.onclick = () => { page = DOCS[b.dataset.i]; helper(); })); $("form", h).onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) ask(input.value); }; $$(".c", h).forEach((b) => (b.onclick = () => { input.value = b.textContent; ask(b.textContent); })); helper(); }

/* ---- The story moves with the page ---- */
{
  const pin = $(".pin"), scenes = $$(".scene"), arts = $$(".says article"), spans = $$(".codes span"), wideEnough = matchMedia("(min-width:1040px) and (min-height:620px)"); let on = 0, was = -1;
  const jump = (i) => { const r = pin.getBoundingClientRect(), room = r.height - innerHeight; scrollTo({ top: scrollY + r.top + room * [0.04, .5, .97][i], behavior: calm ? "auto" : "smooth" }); };
  arts.forEach((a, i) => ($("h3 button", a).onclick = () => jump(i)));
  const lines = (k) => spans.forEach((s, i) => s.toggleAttribute("data-on", i < k * spans.length));
  loop(pin, () => {
    if (!wideEnough.matches) { if (was !== -2) { was = -2; scenes.forEach((s) => (s.style.transform = "")); lines(1); } return; }
    const r = pin.getBoundingClientRect(), p = clamp((72 - r.top) / (r.height - innerHeight + 72)); if (p === was) return; was = p;
    const a = ease((p - .24) / .14), b = ease((p - .62) / .14);
    scenes[0].style.transform = `scale(${1 - a * .06}) translateY(${-a * 3}%)`; scenes[1].style.transform = `translateY(${(1 - a) * 103}%) scale(${1 - b * .06})`; scenes[2].style.transform = `translateY(${(1 - b) * 103}%)`;
    const now = p < .31 ? 0 : p < .69 ? 1 : 2; if (now !== on) { on = now; arts.forEach((e, i) => e.toggleAttribute("data-on", i === now)); }
    scenes.forEach((s, i) => (s.inert = i !== on)); lines(calm ? 1 : clamp((p - .68) / .22));
  });
}

/* ---- The race ---- */
{
  const list = [...MODELS].sort((a, b) => a.date < b.date ? -1 : 1), t0 = Date.parse("2026-09-22"), t1 = Date.parse(list.at(-1).date) + 864e5, box = $(".lanes"), range = $("#when"), out = $(".clock output"), said = $(".said"), play = $("#play"), top = 68;
  for (const m of list) { const a = document.createElement("a"); a.className = "lane"; a.href = "#race"; a.innerHTML = `<span class="n">${mark(m.maker, 22)}<span>${m.name}</span></span><span class="bar"><i></i><b class="tn">${m.score}</b></span>`; a.style.opacity = 0; a.style.transform = "translateY(28rem)"; a.tabIndex = -1; box.append(a); m.el = a; m.i = $("i", a); m.b = $("b", a); }
  let going = false, at = 1, last = "";
  function draw() {
    const t = mix(t0, t1, at), out_ = best(list.filter((m) => Date.parse(m.date) <= t)), first = out_[0], step = box.clientHeight / 7, wide = $(".bar", first.el).clientWidth; out.textContent = day(t); range.value = at * 1000; fill(range);
    for (const m of list) { const i = out_.indexOf(m), on = i >= 0 && i < 7; m.el.style.opacity = on ? 1 : 0; m.el.style.pointerEvents = on ? "" : "none"; m.el.tabIndex = on ? 0 : -1; m.el.style.transform = `translateY(${on ? i * step : 7 * step}px)`; const k = on ? m.score / top * .92 : 0; m.i.style.transform = `scaleX(${k})`; m.b.style.transform = `translateX(${k * wide + 12}px)`; m.el.toggleAttribute("data-first", i === 0); }
    if (first.id !== last) { last = first.id; said.textContent = `${first.name} from ${first.maker} takes the lead on ${day(Date.parse(first.date))}, with a score of ${first.score}.`; if (!calm) said.animate([{ opacity: .2, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.9,.3,1)" }); }
  }
  const label = () => { play.innerHTML = icon(going ? "pause" : "play"); play.setAttribute("aria-label", going ? "Pause" : "Play"); };
  const wake = loop(box, (now, dt) => { if (!going) return false; at = Math.min(1, at + dt / 14000); draw(); if (at === 1) { going = false; label(); } });
  const start = () => { if (at >= 1) at = 0; going = true; label(); wake(); };
  play.onclick = () => { if (going) { going = false; label(); } else start(); }; range.oninput = () => { going = false; label(); at = range.value / 1000; draw(); };
  label(); draw(); new ResizeObserver(draw).observe(box); if (!calm) once(box, start, .5);
}

/* ---- Front page ---- */
{
  const list = NEWS.slice(0, 5), pics = $(".lead-pic"), heads = $(".heads"); pics.innerHTML = list.map(picture).join("");
  heads.innerHTML = list.map((s, i) => `<li><button type="button" class="t">${s.title}</button><div class="more"><div><p class="small mute">${s.source}, ${day(Date.parse(s.date))}</p><div class="row"><button type="button" class="chip">Explain it simply</button><button type="button" class="chip">Why it matters</button></div></div></div></li>`).join("");
  const p = $$(".pic", pics), l = $$("li", heads); let on = -1;
  const show = (i) => { if (i === on) return; p.forEach((e, k) => { e.toggleAttribute("data-was", k === on); if (k !== i) e.removeAttribute("data-on"); }); void pics.offsetWidth; p[i].setAttribute("data-on", ""); l.forEach((e, k) => { e.toggleAttribute("data-on", k === i); $(".t", e).setAttribute("aria-expanded", k === i); }); on = i; };
  l.forEach((e, i) => { $(".t", e).onclick = () => show(i); $$(".chip", e).forEach((c) => (c.onclick = () => { const t = $("#ask textarea"); t.value = `${c.textContent}: ${list[i].title}`; $("#plans").scrollIntoView({ behavior: calm ? "auto" : "smooth" }); t.focus({ preventScroll: true }); })); }); show(0);
}

/* ---- The end: rings that answer to typing ---- */
$("#ask").innerHTML = askBox(); ideas($("#ask"), ["Explain how AI reads my question", "Which open model is best under $1?", "Build a booking page for my studio", "Read this contract and list the risks"]);
{ const p = PLANS[2], b = $(".pro"); let inr = false; b.innerHTML = `<h3>Pro</h3><div class="cost"><b class="tn"></b><span class="mute">a month</span></div><p class="mute small">${p.line}</p><ul>${p.adds.map(([n, t]) => `<li>${icon(n)}<span>${t}</span></li>`).join("")}</ul><div class="row"><button type="button" class="btn go">Choose Pro</button><button type="button" class="btn" id="cur">Show in rupees</button></div>`; const c = $(".cost b", b); const say = () => { c.textContent = inr ? `₹${p.inr}` : `$${p.usd}`; $("#cur").textContent = inr ? "Show in dollars" : "Show in rupees"; }; $("#cur").onclick = () => { inr = !inr; say(); }; say(); }
{
  const sec = $(".last"), cv = $("canvas", sec), g = cv.getContext("2d"), waves = []; let W = 0, H = 0, m = { x: 0, y: 0 }, c = { x: 0, y: 0 };
  const size = () => { const s = Math.min(2, devicePixelRatio); W = sec.clientWidth; H = sec.clientHeight; cv.width = W * s; cv.height = H * s; g.setTransform(s, 0, 0, s, 0, 0); draw(performance.now()); };
  const heat = ["--e4", "--e4", "--e3", "--e3", "--e2", "--e2", "--e1", "--e1", "--e1", "--e1"]; let col = []; const inks = () => { const s = getComputedStyle(document.documentElement); col = heat.map((n) => s.getPropertyValue(n)); draw(performance.now()); };
  function draw(now) {
    if (!W || !col.length) return; c.x += (m.x - c.x) * .05; c.y += (m.y - c.y) * .05; g.clearRect(0, 0, W, H); const step = Math.max(46, W / 24), cx = W * (W > 940 ? .3 : .5), cy = H * (W > 940 ? .5 : .3); while (waves.length && now - waves[0] > 2600) waves.shift();
    for (let r = 1; r < 26; r++) { let push = 0; for (const w of waves) { const d = (now - w) / 2600 * 26 - r; push += Math.exp(-d * d * .5) * (1 - (now - w) / 2600); } const calmR = r * step + Math.sin(now / 2600 + r * .5) * 4 + push * 16; g.beginPath(); for (let i = 0; i <= 90; i++) { const t = i / 90 * Math.PI * 2, f = calmR * (1 + .13 * Math.sin(t * 2 + r * .16 + now / 14000) + .06 * Math.sin(t * 3 - r * .3)); const x = cx + c.x * r * 1.6 + Math.cos(t) * f * 1.25, y = cy + c.y * r * 1.6 + Math.sin(t) * f * .72; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = col[Math.min(9, Math.floor(r / 1.6))]; g.globalAlpha = clamp(.42 - r * .014 + push * .5, .06, 1); g.lineWidth = r % 5 ? 1 : 2; g.stroke(); } g.globalAlpha = 1;
  }
  new ResizeObserver(size).observe(sec); inks(); addEventListener("themechange", inks); if (!calm) { loop(sec, (now) => { draw(now); }); sec.addEventListener("pointermove", (e) => { m.x = (e.clientX / W - .5) * 14; m.y = ((e.clientY - sec.getBoundingClientRect().y) / H - .5) * 14; }); $("#ask textarea").addEventListener("input", () => { waves.push(performance.now()); if (waves.length > 6) waves.shift(); }); once(sec, () => waves.push(performance.now()), .3); }
}
