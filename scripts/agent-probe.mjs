#!/usr/bin/env node
// Tool-calling conformance probe for the agent-grade free tier.
//
// A model being "free" and "tool-capable" in the catalog says nothing about
// whether it can drive an agent on the route this deployment dials. This asks
// each candidate, through the running app's own gateway, to do the three things
// an agent loop needs:
//
//   1. call a tool natively,
//   2. failing that, call it through the text protocol,
//   3. use a tool result in its answer.
//
// The verdicts are what `AGENT_GRADE_FREE` in lib/catalog/agent-tier.ts is
// ordered by. Re-run it when the free catalog shifts.
//
//   node scripts/agent-probe.mjs                      top free models, by intelligence
//   node scripts/agent-probe.mjs glm-5-3-flash ...    specific model ids
//   ATLAS_URL=http://localhost:3000 PROBE_LIMIT=8 node scripts/agent-probe.mjs
//
// Each model costs up to three requests against the operator's free allowance,
// and the chat route rate-limits a caller to 40 per five minutes — hence the
// default limit of 10.

const BASE = process.env.ATLAS_URL ?? "http://localhost:3000";
const LIMIT = Number(process.env.PROBE_LIMIT ?? 10);
const TIMEOUT_MS = Number(process.env.PROBE_TIMEOUT_MS ?? 90_000);

const TOOL = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current weather for a city.",
    parameters: {
      type: "object",
      properties: { city: { type: "string", description: "City name" } },
      required: ["city"],
    },
  },
};
const ASK = [
  { role: "system", content: "You are a helpful assistant. Use tools when they help." },
  { role: "user", content: "What is the weather in Paris right now? Use the get_weather tool." },
];

/** POST to the gateway and collect the SSE events. */
async function chat(body) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const events = [];
  try {
    const res = await fetch(`${BASE}/api/v1/router/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxTokens: 400, temperature: 0, ...body }),
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) {
      let detail = "";
      try {
        detail = (await res.json()).code ?? "";
      } catch {}
      return { events, error: `http ${res.status}${detail ? ` ${detail}` : ""}`, ms: Date.now() - started };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const frames = buf.split("\n\n");
      buf = frames.pop() ?? "";
      for (const f of frames) {
        const line = f.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        try {
          events.push(JSON.parse(line.slice(5).trim()));
        } catch {}
      }
    }
  } catch (e) {
    return { events, error: ctrl.signal.aborted ? "timeout" : String(e?.message ?? e), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
  const err = events.find((e) => e.type === "error");
  return { events, error: err ? `${err.code ?? "error"}` : undefined, ms: Date.now() - started };
}

function goodCall(events) {
  const call = events.find((e) => e.type === "tool_call" && e.name === "get_weather");
  if (!call) return null;
  try {
    const args = JSON.parse(call.arguments || "{}");
    return typeof args.city === "string" && /paris/i.test(args.city) ? call : null;
  } catch {
    return null;
  }
}

async function probe(modelId) {
  const row = { model: modelId, native: "-", text: "-", followUp: "-", mode: "none", ms: 0, note: "" };

  const native = await chat({ modelId, messages: ASK, tools: [TOOL], toolProtocol: "native" });
  row.ms = native.ms;
  let call = null;
  if (native.error) {
    row.native = "error";
    row.note = native.error;
  } else if (native.events.some((e) => e.type === "capability")) {
    row.native = "rejected";
  } else if ((call = goodCall(native.events))) {
    row.native = "ok";
    row.mode = "native";
  } else {
    row.native = "no-call";
  }

  if (row.mode === "none" && !/key_required|model_not_found|no_provider/.test(row.note)) {
    const text = await chat({ modelId, messages: ASK, tools: [TOOL], toolProtocol: "text" });
    if (text.error) {
      row.text = "error";
      row.note = row.note || text.error;
    } else if ((call = goodCall(text.events))) {
      row.text = "ok";
      row.mode = "text";
      row.ms = text.ms;
    } else {
      row.text = "no-call";
    }
  }

  if (call) {
    const follow = await chat({
      modelId,
      toolProtocol: row.mode,
      tools: [TOOL],
      messages: [
        ...ASK,
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: call.id, type: "function", function: { name: "get_weather", arguments: call.arguments } }],
        },
        { role: "tool", tool_call_id: call.id, content: '{"city":"Paris","tempC":18,"sky":"sunny"}' },
      ],
    });
    const answer = follow.events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    if (follow.error) {
      row.followUp = "error";
      row.note = row.note || follow.error;
    } else if (/18/.test(answer)) {
      row.followUp = "ok";
    } else if (follow.events.some((e) => e.type === "tool_call")) {
      row.followUp = "re-called";
    } else {
      row.followUp = "ignored";
    }
  }

  row.grade = row.mode !== "none" && row.followUp === "ok" ? row.mode : "none";
  return row;
}

async function candidates() {
  if (process.argv.length > 2) return process.argv.slice(2);
  const res = await fetch(`${BASE}/api/v1/catalog`);
  const { models = [] } = await res.json();
  const score = (m) => m.benchmarks?.find((b) => b.key === "aa-intelligence")?.score ?? 0;
  const freeish = (m) => m.routes?.some((r) => r.provider === "nvidia" || /:free$/.test(r.model));
  return models
    .filter((m) => freeish(m) && m.status !== "deprecated" && m.status !== "upcoming")
    .sort((a, b) => score(b) - score(a))
    .slice(0, LIMIT)
    .map((m) => m.id);
}

const ids = await candidates();
console.log(`Probing ${ids.length} models through ${BASE}\n`);
const rows = [];
for (const id of ids) {
  const row = await probe(id);
  rows.push(row);
  console.log(
    `${row.model.padEnd(36)} native:${row.native.padEnd(9)} text:${row.text.padEnd(8)} follow-up:${row.followUp.padEnd(9)} => ${String(row.grade).padEnd(6)} ${String(row.ms).padStart(6)}ms ${row.note}`,
  );
}
const usable = rows.filter((r) => r.grade !== "none");
console.log(`\n${usable.length}/${rows.length} agent-grade: ${usable.map((r) => `${r.model}(${r.grade})`).join(", ") || "none"}`);
if (process.env.PROBE_JSON) console.log(JSON.stringify(rows));
