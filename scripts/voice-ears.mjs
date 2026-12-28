// Makes public/voice/ears.json, by which voice tells the languages apart (lib/voice/ears.ts).
//
//   node scripts/voice-ears.mjs <folder>
//
// <folder>/words/<code>.tsv   sentences of Google's FLEURS, "train" part (CC BY 4.0, huggingface.co/datasets/google/fleurs)
// <folder>/heard/chrome-<code>-<n>.json   what Chrome's recognisers wrote for recordings of the "test" part:
//                             [{ l: "bn", text: "[finished words 0.82](guessed words 0.01)" }, …]
// It says how often it is right on recordings it has not learned from, then learns from all.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { EARS, openEars, rows, runsOf, traits, whichLanguage, wordsOf } from "../lib/voice/ears.ts";

const from = process.argv[2];
const mean = (v) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
const byLevel = (counts) => {
  const out = [];
  for (const [k, n] of [...counts].sort(([a], [b]) => (a < b ? -1 : 1))) if (n > 1) (out[Math.round(Math.log2(n))] ??= []).push(k);
  return Array.from(out, (l) => l ?? []);
};

const langs = {};
for (const code of EARS) {
  const words = new Map(), runs = new Map(), seen = new Set();
  let n = 0;
  for (const line of readFileSync(`${from}/words/${code}.tsv`, "utf8").split("\n")) {
    const t = line.split("\t")[2];
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const list = wordsOf(t);
    n += list.length;
    for (const w of list) words.set(w, (words.get(w) ?? 0) + 1);
    for (const r of runsOf(list)) runs.set(r, (runs.get(r) ?? 0) + 1);
  }
  langs[code] = { n, w: byLevel(words).map((l) => l.join(" ")), g: byLevel(runs).map((l) => l.join("")) };
}

const tests = readdirSync(`${from}/heard`).filter((f) => f.startsWith("chrome") && EARS.includes(f.slice(7, 9))).map((f) => ({
  code: f.slice(7, 9),
  fold: +f[10],
  name: f.slice(7, 11),
  heard: Object.fromEntries(JSON.parse(readFileSync(`${from}/heard/${f}`, "utf8")).filter((o) => EARS.includes(o.l)).map((o) => {
    const parts = [...o.text.matchAll(/[[(](.*?) (\d\.\d\d)[\])]/g)];
    return [o.l, { text: parts.map((p) => p[1]).join(" ").trim(), sure: Math.max(0, ...parts.map((p) => +p[2])), final: o.text.includes("[") }];
  })),
}));

function learn(from) {
  const bare = openEars({ langs, habit: {}, weights: [] });
  const habit = {};
  for (const code of EARS) {
    const other = from.filter((t) => t.code !== code).map((t) => traits(bare, code, t.heard[code] ?? { text: "", sure: 0, final: false }));
    habit[code] = other[0].map((_, j) => { const v = other.map((o) => o[j]); const m = mean(v); return [+m.toFixed(4), +(Math.sqrt(mean(v.map((x) => (x - m) ** 2))) || 1).toFixed(4)]; });
  }
  const ears = { ...bare, habit };
  const said = from.map((t) => { const codes = EARS.filter((c) => t.heard[c]?.text.trim()); return { x: rows(ears, t.heard, codes), is: codes.indexOf(t.code) }; }).filter((t) => t.is >= 0);
  let w = Array(said[0].x[0].length).fill(0);
  for (let round = 0; round < 500; round++) {
    const g = w.map(() => 0);
    for (const { x, is } of said) {
      const p = x.map((r) => r.reduce((a, v, j) => a + v * w[j], 0)), most = Math.max(...p), e = p.map((v) => Math.exp(v - most)), all = e.reduce((a, b) => a + b, 0);
      x.forEach((r, i) => { const d = (i === is ? 1 : 0) - e[i] / all; r.forEach((v, j) => { g[j] += d * v; }); });
    }
    w = w.map((v, j) => v + 0.25 * (g[j] / said.length - 0.01 * v));
  }
  return { langs, habit, weights: w.map((v) => +v.toFixed(4)) };
}

let right = 0, two = 0, sure = 0, sureRight = 0, stayed = 0; const wrong = [];
for (const fold of new Set(tests.map((t) => t.fold))) {
  const ears = openEars(learn(tests.filter((t) => t.fold !== fold)));
  for (const t of tests.filter((t) => t.fold === fold)) {
    const g = whichLanguage(ears, t.heard);
    if (g[0]?.code === t.code) right++; else wrong.push(`${t.name}>${g[0]?.code}`);
    if (g.slice(0, 2).some((x) => x.code === t.code)) two++;
    if (g[0]?.chance > 0.7) { sure++; if (g[0].code === t.code) sureRight++; }
    if (whichLanguage(ears, t.heard, { [t.code]: 1.5 })[0]?.code === t.code) stayed++;
  }
}
console.log(`right ${right} of ${tests.length}; among the first two ${two}; when sure ${sureRight} of ${sure}; when it was the language of the last turn ${stayed}. Wrong: ${wrong.join(" ")}`);
const out = JSON.stringify({ from: "Sentences from Google FLEURS, CC BY 4.0", ...learn(tests) });
writeFileSync("public/voice/ears.json", out);
console.log(`public/voice/ears.json, ${Math.round(out.length / 1024)} thousand characters`);
