/* What all four designs share: the pages, the example conversation, a build that runs, the model list.
   How it looks is up to each design. No model is called: answers are examples made from the real model data. */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (n, s = 18) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
// Each use gets its own ids, or a colour defined inside a hidden copy is lost.
let used = 0;
const art = (maker) => { used++; return LOGOS[maker]?.replace(/(id="|url\(#|href="#)l/g, "$1u" + used + "l"); };
const logo = (maker) => `<span class="logo" aria-hidden="true">${art(maker) ?? `<b>${esc(maker[0])}</b>`}</span>`;
const usd = (p) => "$" + (p < 1 ? p.toFixed(2) : Number.isInteger(p) ? p : p.toFixed(2));
const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const reads = (n) => (n >= 1e6 ? +(n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "K");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
const MARK = `<svg class="mark" viewBox="0 0 32 32" fill="none" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-width="2.1"><path opacity=".35" d="M4.5 25C7.6 23.9 11.3 17.4 14.8 13.8C19.1 17.4 23.7 23.9 27.5 25"/><path opacity=".62" d="M8.5 19C10.4 18.2 12.8 13.2 15 10.5C17.9 13.2 21 18.2 23.5 19"/><path class="tip" stroke-width="2.5" d="M11.5 13.5C12.6 12.9 13.9 9.4 15.2 7.5C17.1 9.4 19.1 12.9 20.7 13.5"/></svg>`;
const byName = (n) => MODELS.find((m) => m.name === n);
const hour = new Date().getHours(), GREETING = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

/* ---------- Pages ---------- */
const PAGES = [["home", "Home", "House"], ["chat", "Chat", "MessageCircle"], ["code", "Code", "SquareTerminal"], ["models", "Models", "Mountain"]];
const listeners = [];
const onView = (f) => listeners.push(f);
function go(view, focus = true) {
  if (!PAGES.some(([v]) => v === view)) view = "home";
  document.body.dataset.view = view;
  $("#home").hidden = view !== "home"; $("#app").hidden = view === "home";
  $$("#app [data-page]").forEach((s) => (s.hidden = s.dataset.page !== view));
  $$("[data-go]").forEach((b) => (b.dataset.go === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  scrollTo(0, 0); listeners.forEach((f) => f(view));
  if (focus && matchMedia("(pointer:fine)").matches) $(`#app [data-page="${view}"] textarea`)?.focus({ preventScroll: true });
  try { history.replaceState(null, "", "#" + view); parent !== window && parent.postMessage({ view }, "*"); } catch {}
}
addEventListener("message", (e) => e.data?.go && go(e.data.go));

/* ---------- Message box ---------- */
let chosen = "Best free model";
function askBox({ where, hint, label, big }) {
  return `<form class="ask${big ? " big" : ""}" data-where="${where}" autocomplete="off"><div class="chips"></div>
  <textarea rows="${big ? 2 : 1}" placeholder="${hint}" aria-label="${label}" id="ask-${where}-${big ? "home" : "app"}"></textarea>
  <div class="row"><button type="button" class="round" data-menu="add" aria-label="Add to the message">${icon("Plus")}</button><span class="gap"></span>
  <button type="button" class="pick" data-menu="model" aria-label="Choose a model"><span class="which">${chosen}</span>${icon("ChevronDown", 15)}</button>
  <button class="send" aria-label="Send" disabled>${icon("ArrowUp", 19)}</button></div></form>`;
}
document.addEventListener("input", (e) => {
  const t = e.target; if (t.tagName !== "TEXTAREA") return;
  t.style.height = "auto"; t.style.height = Math.min(200, t.scrollHeight) + "px";
  const f = t.closest(".ask"); if (f) { $(".send", f).disabled = !t.value.trim(); f.classList.toggle("typing", !!t.value.trim()); document.dispatchEvent(new CustomEvent("typing", { detail: t.value.length })); }
});
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "TEXTAREA" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.closest("form")?.requestSubmit(); }
  if (e.key === "Escape") closeMenu(true);
});
document.addEventListener("submit", (e) => {
  e.preventDefault(); const f = e.target; if (!f.matches(".ask")) return;
  const t = $("textarea", f), said = t.value.trim(); if (!said) return;
  t.value = ""; t.dispatchEvent(new Event("input", { bubbles: true })); send(said, f.dataset.where);
});
/** From anywhere: a wish for an app goes to Code, the rest to Chat. */
function send(said, where = "auto") {
  if (where === "auto") where = /\b(build|make|create|app|game|website|landing page)\b/i.test(said) ? "code" : "chat";
  go(where, false); where === "code" ? build(said) : answer(said);
}

/* ---------- Menus ---------- */
let menu = null;
function closeMenu(back) { if (!menu) return; const b = menu.from; menu.el.remove(); menu = null; b.setAttribute("aria-expanded", "false"); if (back) b.focus(); }
function openMenu(b, items) {
  const same = menu?.from === b; closeMenu(); if (same) return;
  const el = document.createElement("div"); el.className = "menu"; el.setAttribute("role", "menu");
  el.innerHTML = items.map((i, n) => `<button type="button" role="menuitem" data-n="${n}">${i.pic ?? ""}<span>${esc(i.label)}${i.note ? `<small>${esc(i.note)}</small>` : ""}</span>${i.on ? icon("Check", 16) : ""}</button>`).join("");
  document.body.append(el); const r = b.getBoundingClientRect(), m = el.getBoundingClientRect();
  el.style.left = Math.max(10, Math.min(innerWidth - m.width - 10, r.right - m.width > 10 ? r.right - m.width : r.left)) + "px";
  el.style.top = (r.top - m.height - 8 > 8 ? r.top - m.height - 8 : Math.min(innerHeight - m.height - 8, r.bottom + 8)) + "px";
  menu = { el, from: b }; b.setAttribute("aria-expanded", "true"); $("button", el).focus({ preventScroll: true });
  el.onclick = (e) => { const x = e.target.closest("button"); if (x) { closeMenu(); items[x.dataset.n].do(); } };
  el.onkeydown = (e) => { const all = $$("button", el), i = all.indexOf(document.activeElement); if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus(); } };
}
const TOP = ["Best free model", "Claude Opus 5.6", "GPT-6.3 Astra", "Gemini 4 Neon", "Claude Sonnet 5.6", "Kimi K3.1 Pro", "Mistral 5 Flash"];
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go],[data-ask],[data-menu],[data-tab],[data-copy]");
  if (!b) { if (!e.target.closest(".menu")) closeMenu(); return; }
  if (b.dataset.menu === "model") openMenu(b, TOP.map((n) => { const m = byName(n); return { label: n, note: m ? `Score ${m.score}, ${usd(m.price)} per million tokens` : "Changes by itself when one is slow", pic: m ? logo(m.maker) : `<span class="logo">${MARK}</span>`, on: n === chosen, do: () => { chosen = n; $$(".which").forEach((w) => (w.textContent = n)); } }; }));
  else if (b.dataset.menu === "add") { const f = b.closest("form"), chips = $(".chips", f); openMenu(b, [["Search the web", "Globe"], ["Research in depth", "Layers"], ["Plan first", "ListChecks"]].map(([label, i]) => ({ label, pic: icon(i), on: !!$(`[data-chip="${label}"]`, chips), do: () => { const had = $(`[data-chip="${label}"]`, chips); if (had) had.remove(); else { chips.insertAdjacentHTML("beforeend", `<button type="button" class="chip" data-chip="${label}" aria-label="Remove ${label}">${icon(i, 15)}${label}${icon("X", 14)}</button>`); chips.lastElementChild.onclick = (x) => x.currentTarget.remove(); } $("textarea", f).focus(); } }))); }
  else if (b.dataset.tab) tab(b.dataset.tab);
  else if (b.dataset.ask) send(b.dataset.ask, b.dataset.where);
  else if (b.dataset.go) { closeMenu(); go(b.dataset.go); }
});

/* ---------- Ranking with a price ---------- */
const PRICES = [0.05, 0.1, 0.15, 0.25, 0.5, 0.75, 1, 1.5, 2.25, 4, 8, 16];
function ranking(el, { open = true, at = 6, count = 5, say } = {}) {
  el.classList.add("ranking"); const id = "p" + Math.random().toString(36).slice(2, 7);
  el.innerHTML = `<div class="price"><label for="${id}">Most I would pay</label><input id="${id}" type="range" min="0" max="${PRICES.length - 1}" value="${at}"><output></output></div><ol class="bars"></ol><p class="note">Scores by Artificial Analysis. Price per million tokens.</p>`;
  const list = $(".bars", el), input = $("input", el), rows = new Map();
  const show = () => {
    const price = PRICES[input.value], best = MODELS.filter((m) => (!open || m.open) && m.price <= price).slice(0, count);
    input.style.setProperty("--at", (input.value / (PRICES.length - 1)) * 100 + "%"); $("output", el).textContent = usd(price); input.setAttribute("aria-valuetext", usd(price));
    const before = new Map([...rows].map(([k, r]) => [k, r.getBoundingClientRect().top]));
    for (const [k, r] of rows) if (!best.some((m) => m.id === k)) { r.remove(); rows.delete(k); }
    best.forEach((m, i) => {
      let r = rows.get(m.id); const fresh = !r;
      if (fresh) { r = document.createElement("li"); r.innerHTML = `${logo(m.maker)}<span class="nm">${esc(m.name)}</span><span class="bar"><i style="width:${(m.score / 65) * 100}%"></i></span><b>${m.score}</b><span class="pr">${usd(m.price)}</span>`; rows.set(m.id, r); }
      r.classList.toggle("first", i === 0); if (list.children[i] !== r) list.insertBefore(r, list.children[i] ?? null);
      if (calm) return; if (fresh) r.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.16,1,.3,1)" });
      else { const y = before.get(m.id) - r.getBoundingClientRect().top; if (y) r.animate([{ transform: `translateY(${y}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" }); }
    });
    say?.(best[0], price);
  };
  input.oninput = show; show();
}

/* ---------- The small apps Code makes ---------- */
const APPS = {
  timer: { name: "Focus timer", url: "focus-timer", files: [["index.html", 34], ["style.css", 61], ["timer.js", 48]], draw(el) {
    el.classList.add("mini", "timer"); el.innerHTML = `<p>Session <b>1</b> of 4</p><div class="dial"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="88"/><circle class="done" cx="100" cy="100" r="88" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg><time>25:00</time></div><div><button type="button" class="main">Start</button><button type="button">Reset</button></div>`;
    let left = 1500, run = 0; const [a, b] = $$("button", el);
    const show = () => { $("time", el).textContent = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`; $(".done", el).style.strokeDashoffset = 100 - (left / 1500) * 100; };
    const stop = () => { clearInterval(run); run = 0; a.textContent = "Start"; };
    a.onclick = () => { if (run) return stop(); a.textContent = "Pause"; run = setInterval(() => { if (!el.isConnected || !left) return stop(); left--; show(); }, 1000); }; b.onclick = () => { stop(); left = 1500; show(); }; show(); } },
  tip: { name: "Tip calculator", url: "tip-calculator", files: [["index.html", 29], ["style.css", 54], ["tip.js", 26]], draw(el) {
    el.classList.add("mini", "tipper"); const k = Math.random().toString(36).slice(2, 6);
    el.innerHTML = `<label for="b${k}">Bill<input id="b${k}" inputmode="decimal" value="84.50"></label><label for="t${k}">Tip <output>18%</output><input id="t${k}" type="range" min="0" max="30" value="18"></label><label for="n${k}">People<input id="n${k}" type="number" min="1" max="20" value="3"></label><div class="sum"><span>Each pays</span><strong></strong><small></small></div>`;
    const [b, t, n] = $$("input", el); const show = () => { const bill = parseFloat(b.value.replace(",", ".")) || 0, tip = (bill * t.value) / 100, each = (bill + tip) / Math.max(1, +n.value || 1); t.style.setProperty("--at", (t.value / 30) * 100 + "%"); $("output", el).textContent = t.value + "%"; $("strong", el).textContent = "$" + each.toFixed(2); $("small", el).textContent = `$${tip.toFixed(2)} tip, $${(bill + tip).toFixed(2)} in all`; }; el.oninput = show; show(); } },
};
const LOOKS = [["Make it blue", { "--app": "#2f5bea", "--app-ink": "#fff" }], ["Make it green", { "--app": "#1c7c54", "--app-ink": "#fff" }], ["Make it dark", { "--app-bg": "#15171c", "--app-text": "#f2f3f5", "--app-line": "#ffffff26" }]];
const wear = (el, set) => { for (const k in set) el.style.setProperty(k, set[k]); };

/* ---------- Side by side ---------- */
function sideBySide(names) {
  const list = names.map(byName), best = { score: Math.max(...list.map((m) => m.score)), price: Math.min(...list.map((m) => m.price)) };
  return `<div class="versus" style="--n:${list.length}">${list.map((m) => `<section>${logo(m.maker)}<h3>${esc(m.name)}</h3><p>${esc(m.maker)}</p><dl><div class="${m.score === best.score ? "win" : ""}"><dt>Score</dt><dd>${m.score}</dd></div><div class="${m.price === best.price ? "win" : ""}"><dt>Per million tokens</dt><dd>${usd(m.price)}</dd></div><div><dt>Reads at once</dt><dd>${reads(m.reads)}</dd></div><div><dt>Released</dt><dd>${day(m.date)}</dd></div></dl></section>`).join("")}</div>`;
}

/* ---------- Chat ---------- */
const IDEAS = ["Which open model is best under $1?", "Compare Claude Opus 5.6, GPT-6.3 Astra and Gemini 4 Neon", "Build a tip calculator"];
const steps = (list, done) => `<details class="steps"><summary>${icon("Check", 16)}<span>${done}</span>${icon("ChevronDown", 15)}</summary><ul>${list.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>`;
async function type(el, text) { if (calm) return (el.innerHTML = text); const parts = text.split(/(?<=\s)/); let s = ""; for (const p of parts) { s += p; el.innerHTML = s; follow(el); await wait(16 + p.length * 3); } }
const follow = (el) => { const t = el.closest(".thread"); if (t && t.scrollHeight - t.scrollTop - t.clientHeight < 320) t.scrollTop = t.scrollHeight; };
let busy = false;
function say(thread, said) {
  thread.closest("[data-page]").classList.add("begun");
  thread.insertAdjacentHTML("beforeend", `<div class="msg me"><p>${esc(said)}</p></div><div class="msg ai"><div class="now"><span class="pulse">${MARK}</span><span class="doing">Thinking</span></div></div>`);
  thread.scrollTop = thread.scrollHeight; return thread.lastElementChild;
}
async function answer(said) {
  if (busy) return; busy = true; document.body.classList.add("busy");
  const el = say($("#thread"), said), doing = $(".doing", el), q = said.toLowerCase();
  const add = (html) => { el.insertAdjacentHTML("beforeend", html); follow(el); return el.lastElementChild; };
  const settle = (list, done) => { $(".now", el).outerHTML = steps(list, done); };
  try {
    await wait(700);
    if (/compare|versus|\bvs\b|better/.test(q)) {
      doing.textContent = "Looking up three models"; await wait(1100); settle(["Read scores, prices and dates from the Atlas model list"], "Looked up 3 models");
      await type(add("<p></p>"), `<strong>Claude Opus 5.6</strong> scores highest of the three, at 65. <strong>Gemini 4 Neon</strong> costs the least, at $6 per million tokens, and is six points behind.`); add(sideBySide(["Claude Opus 5.6", "GPT-6.3 Astra", "Gemini 4 Neon"]));
    } else if (/model|open|cheap|price|under|\$/.test(q)) {
      doing.textContent = "Checking today's scores and prices"; await wait(1100); settle(["Read 45 rated models", "Kept the open ones", "Sorted by score"], "Checked 45 models");
      const p = add("<p></p>"); await type(p, `<strong>${MODELS.filter((m) => m.open && m.price <= 1)[0].name}</strong> is the strongest open model for up to $1. Move the slider to change what you would pay.`);
      ranking(add("<div></div>"), { say: (m, price) => { if (p.dataset.ready) p.innerHTML = m ? `<strong>${esc(m.name)}</strong> is the strongest open model for up to ${usd(price)}. It scores ${m.score}.` : `No rated open model costs ${usd(price)} or less.`; p.dataset.ready = 1; } });
    } else if (/calculator|timer|build|app/.test(q)) {
      const app = /timer|focus/.test(q) ? APPS.timer : APPS.tip; doing.textContent = `Writing ${app.files[2][0]}`; await wait(1200); settle([...app.files.map((f) => `Wrote ${f[0]}`), "Opened it and tried every button"], `Built and tried the ${app.name.toLowerCase()}`);
      await type(add("<p></p>"), "Here it is, running. Change the numbers, or tell me what should be different."); const box = add(`<div class="made"><div></div><div class="looks"></div></div>`); app.draw(box.firstElementChild); looks($(".looks", box), box.firstElementChild);
    } else { doing.textContent = "Reading your question"; await wait(700); $(".now", el).remove(); await type(add("<p></p>"), "This is a design to look at, so no model is connected and I can't answer that here. These examples work:"); add(`<div class="ideas">${IDEAS.map((i) => `<button type="button" data-ask="${esc(i)}" data-where="chat">${esc(i)}</button>`).join("")}</div>`); }
    add(`<div class="acts"><button type="button" class="round" aria-label="Copy the answer" data-copy>${icon("Copy", 16)}</button><button type="button" class="round" aria-label="Good answer" aria-pressed="false">${icon("ThumbsUp", 16)}</button><span>Best free model, example answer</span></div>`);
    const [c, g] = $$(".acts button", el); c.onclick = async () => { try { await navigator.clipboard.writeText($("p", el).textContent); } catch {} c.innerHTML = icon("Check", 16); setTimeout(() => (c.innerHTML = icon("Copy", 16)), 1400); }; g.onclick = () => g.setAttribute("aria-pressed", g.getAttribute("aria-pressed") !== "true");
  } finally { busy = false; document.body.classList.remove("busy"); const t = $("#thread"); t.scrollTo({ top: t.scrollHeight, behavior: calm ? "auto" : "smooth" }); }
}
function looks(el, app) { el.innerHTML = LOOKS.map(([l], i) => `<button type="button" data-l="${i}">${l}</button>`).join(""); el.onclick = (e) => { const b = e.target.closest("button"); if (b) wear(app, LOOKS[b.dataset.l][1]); }; }

/* ---------- Code ---------- */
const CODE = `const FULL = 25 * 60;\nlet left = FULL, running = null;\n\nfunction show() {\n  const m = String(Math.floor(left / 60)).padStart(2, "0");\n  const s = String(left % 60).padStart(2, "0");\n  time.textContent = \`\${m}:\${s}\`;\n  ring.style.strokeDashoffset = 100 - (left / FULL) * 100;\n}\n\nstart.onclick = () => {\n  if (running) return stop();\n  start.textContent = "Pause";\n  running = setInterval(() => { left--; show(); }, 1000);\n};`;
const TIP = `const bill = parseFloat(form.bill.value) || 0;\nconst tip = bill * form.tip.value / 100;\nconst people = Math.max(1, form.people.value);\n\neach.textContent = money((bill + tip) / people);\ntotal.textContent = money(bill + tip);`;
function tab(name) { $$("[data-tab]").forEach((t) => t.setAttribute("aria-selected", t.dataset.tab === name)); $$("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== name)); }
async function build(said) {
  if (busy) return; busy = true; document.body.classList.add("busy");
  const page = $('#app [data-page="code"]'), el = say($("#task"), said), q = said.toLowerCase(), app = /tip|calculator|bill/.test(q) ? APPS.tip : APPS.timer, known = /tip|calculator|bill|timer|focus|pomodoro/.test(q);
  page.classList.add("split"); const shot = $("#shot"), term = $("#term"), diff = $("#diff"), plan = $("#plan");
  $("#url").textContent = "localhost:5173"; shot.innerHTML = `<div class="wait"><span class="pulse">${MARK}</span>The app opens here as soon as it runs</div>`; term.textContent = ""; diff.innerHTML = '<p class="note">Nothing changed yet.</p>';
  const PLAN = ["Page with the parts it needs", "Look and spacing, for phones too", "Make it work", "Open it and try every button"]; const tick = (n) => (plan.innerHTML = PLAN.map((p, i) => `<li class="${i < n ? "done" : i === n ? "on" : ""}">${icon(i < n ? "Check" : "ChevronDown", 15)}${p}</li>`).join("")); tick(0); tab("plan");
  const doing = $(".doing", el), log = document.createElement("ul"); log.className = "log"; el.prepend(log);
  const did = (i, a, b = "") => { log.insertAdjacentHTML("beforeend", `<li>${icon(i, 16)}<span>${a}</span><em>${b}</em></li>`); follow(el); };
  try {
    await wait(900); did("ListChecks", "Made a plan", "4 steps");
    for (const [n, [f, lines]] of app.files.entries()) { doing.textContent = `Writing ${f}`; tick(n); await wait(900); did("FileText", `Wrote ${f}`, `+${lines}`); }
    diff.innerHTML = `<header><b>${app.files[2][0]}</b><span class="plus">+${app.files[2][1]}</span></header><pre>${(app === APPS.tip ? TIP : CODE).split("\n").map((l) => `<span>${esc(l) || " "}</span>`).join("")}</pre>`;
    tick(3); doing.textContent = "Opening it"; tab("terminal"); for (const l of ["$ npm run dev", "", "  ready in 212 ms", "  http://localhost:5173/"]) { term.textContent += l + "\n"; await wait(240); }
    tab("browser"); const box = document.createElement("div"); shot.replaceChildren(box); app.draw(box); await wait(700); doing.textContent = "Trying the buttons"; await wait(900);
    did("Globe", "Opened it and tried every button", "no errors"); tick(4); $(".now", el).remove();
    el.insertAdjacentHTML("beforeend", `<p></p><div class="looks"></div>`); await type($("p", el), `${known ? "" : "No model is connected to this design, so I built an example. "}The ${app.name.toLowerCase()} works. Try it on the page beside this, or ask for a change.`); looks($(".looks", el), box);
  } finally { busy = false; document.body.classList.remove("busy"); follow(el); }
}

/* ---------- Models ---------- */
const NEED = { q: "", open: false, at: PRICES.length - 1 };
const fits = (m) => (!NEED.open || m.open) && m.price <= PRICES[NEED.at] && (m.name + " " + m.maker).toLowerCase().includes(NEED.q);
let redraw = [];
function modelsPage(map) {
  return `<header class="head"><div><h1>Models</h1><p>322 models from 56 makers. The 45 with an independent score are on the map.</p></div></header>
  <div class="need"><label class="find">${icon("Search", 17)}<input id="find" type="search" placeholder="Find a model" aria-label="Find a model"></label><button type="button" class="toggle" id="open" aria-pressed="false">Open weights</button><div class="price"><label for="most">Up to</label><input id="most" type="range" min="0" max="${PRICES.length - 1}" value="${PRICES.length - 1}"><output id="mostOut">$16</output></div></div>
  <div class="map" id="map">${map}</div><p class="note" id="found" aria-live="polite"></p><ol class="table" id="table"></ol>`;
}
function fillModels() {
  const list = MODELS.filter(fits), table = $("#table"); $("#mostOut").textContent = usd(PRICES[NEED.at]); $("#most").style.setProperty("--at", (NEED.at / (PRICES.length - 1)) * 100 + "%");
  $("#found").textContent = list.length ? `${list.length} of ${MODELS.length} rated models. ${list[0].name} leads with ${list[0].score}.` : "No rated model fits. Raise the price or clear the search.";
  table.innerHTML = list.map((m) => `<li><button type="button" data-m="${esc(m.id)}">${logo(m.maker)}<span class="nm">${esc(m.name)}<small>${esc(m.maker)}</small></span>${m.open ? '<span class="tag">Open</span>' : "<span></span>"}<span class="bar"><i style="width:${(m.score / 65) * 100}%"></i></span><b>${m.score}</b><span class="pr">${usd(m.price)}</span></button></li>`).join("");
  redraw.forEach((f) => f());
}
function card(m) {
  let c = $("#card"); if (!c) { c = document.createElement("aside"); c.id = "card"; $("#map").append(c); }
  c.innerHTML = `<button type="button" class="round" aria-label="Close">${icon("X", 16)}</button>${logo(m.maker)}<h2>${esc(m.name)}</h2><p>${esc(m.maker)}, ${day(m.date)}</p><dl><div><dt>Score</dt><dd>${m.score}</dd></div><div><dt>Per million</dt><dd>${usd(m.price)}</dd></div><div><dt>Reads</dt><dd>${reads(m.reads)}</dd></div></dl><button type="button" class="main">Ask it something</button>`;
  $(".round", c).onclick = () => c.remove(); $(".main", c).onclick = () => { chosen = m.name; $$(".which").forEach((w) => (w.textContent = m.name)); go("chat"); };
  $("#map").scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
}
/** Price against score, drawn flat. Each maker's own mark is the point. */
function plot(el) {
  const NS = "http://www.w3.org/2000/svg"; const svg = document.createElementNS(NS, "svg"), tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; el.prepend(svg, tip);
  const lay = () => {
    const w = el.clientWidth, h = el.clientHeight; if (!w) return; const small = w < 640, L = 38, R = small ? 16 : 40, T = 26, B = 38, s = small ? 11 : 15; svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const X = (p) => L + ((Math.log10(p) - Math.log10(0.03)) / (Math.log10(24) - Math.log10(0.03))) * (w - L - R), Y = (v) => h - B - (v / 70) * (h - B - T);
    const pts = MODELS.map((m) => ({ m, x: X(m.price), y: Y(m.score), on: fits(m) })); const on = pts.filter((p) => p.on);
    // Push marks apart that lie on each other.
    for (let k = 0; k < 40; k++) for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) { const dx = pts[b].x - pts[a].x || 0.1, dy = pts[b].y - pts[a].y || 0.1, d = Math.hypot(dx, dy), n = s * 1.75; if (d < n) { const f = (n - d) / d / 2; pts[a].x -= dx * f; pts[b].x += dx * f; pts[a].y -= dy * f * 0.4; pts[b].y += dy * f * 0.4; } }
    let best = 0; const line = [...on].sort((a, b) => a.m.price - b.m.price || b.m.score - a.m.score).filter((p) => p.m.score > best && (best = p.m.score));
    const taken = pts.map((p) => [p.x - s, p.y - s, p.x + s, p.y + s]); let names = "";
    line.forEach((p, i) => { if (i) { const o = line[i - 1]; taken.push([o.x, o.y - 2, p.x, o.y + 2], [p.x - 2, p.y, p.x + 2, o.y]); } });
    for (const p of [...line].reverse().concat(on.filter((o) => !line.includes(o)))) { const n = p.m.name, wd = n.length * 6.7 + 4; const spot = [[p.x + s + 5, p.y - 8], [p.x - s - 5 - wd, p.y - 8], [p.x - wd / 2, p.y - s - 19], [p.x - wd / 2, p.y + s + 4]].find(([x, y]) => x > 4 && x + wd < w - 4 && y > 2 && y + 16 < h - B + 4 && taken.every((o) => o[0] > x + wd || o[2] < x || o[1] > y + 16 || o[3] < y)); if (spot) { taken.push([spot[0], spot[1], spot[0] + wd, spot[1] + 16]); names += `<text class="name" x="${spot[0] + 2}" y="${spot[1] + 12.5}">${esc(n)}</text>`; } }
    svg.innerHTML = [0, 20, 40, 60].map((v) => `<path class="grid" d="M${L} ${Y(v)}H${w - R}"/><text class="ax" x="${L - 10}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join("") + [0.05, 0.2, 1, 4, 16].map((p) => `<text class="ax" x="${X(p)}" y="${h - 14}" text-anchor="middle">$${p}</text>`).join("") + (line.length > 1 ? `<path class="best" d="${line.map((p, i) => (i ? `H${p.x.toFixed(1)}V${p.y.toFixed(1)}` : `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`)).join("")}"/>` : "") + names + pts.map((p, i) => `<g class="pt${p.on ? "" : " off"}${p.m.open ? " open" : ""}" data-i="${i}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})" ${p.on ? 'tabindex="0" role="button"' : ""} aria-label="${esc(p.m.name)}, score ${p.m.score}, ${usd(p.m.price)}"><circle r="${s}"/><g transform="translate(${-s * 0.6} ${-s * 0.6}) scale(${(s * 1.2) / 24})">${art(p.m.maker) ?? `<text class="ini" x="12" y="18" text-anchor="middle">${esc(p.m.maker[0])}</text>`}</g></g>`).join("");
    $$(".pt svg", svg).forEach((v) => { v.setAttribute("width", 24); v.setAttribute("height", 24); });
    $$(".pt:not(.off)", svg).forEach((g) => { const p = pts[g.dataset.i]; const show = () => { tip.hidden = false; tip.innerHTML = `<b>${esc(p.m.name)}</b>Score ${p.m.score}, ${usd(p.m.price)} per million tokens`; const tw = tip.offsetWidth; tip.style.transform = `translate(${Math.max(6, Math.min(w - tw - 6, p.x - tw / 2))}px,${p.y > 90 ? p.y - s - 58 : p.y + s + 10}px)`; }; g.onpointerenter = g.onfocus = show; g.onpointerleave = g.onblur = () => (tip.hidden = true); g.onclick = () => { tip.hidden = true; card(p.m); }; g.onkeydown = (e) => e.key === "Enter" && card(p.m); });
  };
  const watch = new ResizeObserver(lay); watch.observe(el); redraw.push(lay);
}

/* ---------- The app around the pages ---------- */
const RECENT = ["Trip to Jaipur, day by day", "Compare three contracts", "Weekly sales, as a chart"];
function start({ map = "", chatTitle = GREETING, codeTitle = "What are we building?", behind = "" } = {}) {
  $("#app").innerHTML = `<nav id="nav" aria-label="Pages"><button type="button" class="brand" data-go="home">${MARK}<span>LLM Atlas</span></button><div class="links">${PAGES.map(([v, l, i]) => `<button type="button" data-go="${v}">${icon(i, 19)}<span>${l}</span></button>`).join("")}</div><div class="recent"><p>Recent</p>${RECENT.map((r) => `<span>${r}</span>`).join("")}</div></nav>
  <main>${behind}<section data-page="chat"><div class="thread" id="thread" tabindex="-1"></div><div class="dock"><h1 class="hello">${chatTitle}</h1>${askBox({ where: "chat", hint: "Ask anything", label: "Ask Atlas" })}<div class="ideas">${IDEAS.map((i) => `<button type="button" data-ask="${esc(i)}" data-where="chat">${esc(i)}</button>`).join("")}</div></div></section>
  <section data-page="code"><div class="talk"><div class="thread" id="task" tabindex="-1"></div><div class="dock"><h1 class="hello">${codeTitle}</h1>${askBox({ where: "code", hint: "Describe what you want built", label: "Describe what you want built" })}<div class="ideas">${["Build a focus timer", "Build a tip calculator"].map((i) => `<button type="button" data-ask="${i}" data-where="code">${i}</button>`).join("")}</div></div></div>
  <div class="pane"><div class="tabs" role="tablist">${[["browser", "Browser", "Globe"], ["changes", "Changes", "Diff"], ["terminal", "Terminal", "Terminal"], ["plan", "Plan", "ListChecks"]].map(([t, l, i]) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${t === "browser"}">${icon(i, 16)}<span>${l}</span></button>`).join("")}</div>
  <div class="view" data-pane="browser"><div class="addr">${icon("RotateCw", 15)}<span id="url"></span></div><div id="shot"></div></div><div class="view" data-pane="changes" hidden><div id="diff"></div></div><div class="view" data-pane="terminal" hidden><pre id="term"></pre></div><div class="view" data-pane="plan" hidden><ul id="plan"></ul></div></div></section>
  <section data-page="models">${modelsPage(map)}</section></main>`;
  $("#find").oninput = (e) => { NEED.q = e.target.value.trim().toLowerCase(); fillModels(); }; $("#most").oninput = (e) => { NEED.at = +e.target.value; fillModels(); };
  $("#open").onclick = (e) => { NEED.open = !NEED.open; e.currentTarget.setAttribute("aria-pressed", NEED.open); fillModels(); };
  $("#table").onclick = (e) => { const b = e.target.closest("[data-m]"); if (b) card(MODELS.find((m) => m.id === b.dataset.m)); };
  fillModels();
}
const begin = () => go(location.hash.slice(1) || "home", false);
