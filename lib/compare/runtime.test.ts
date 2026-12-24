import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import { compareRuntime } from "./runtime";
import { EMPTY_EVIDENCE } from "./types";

const ENV = { configured: ["openrouter", "nvidia"] } as never;
const MODELS = ["one", "two"];
const config = (question = "Why?") => ({ question, modelIds: MODELS, depth: "quick" as const });

/** A server that answers when the test says so. */
function server() {
  const calls: { path: string; signal?: AbortSignal | null; answer: (r: Response) => void }[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    new Promise<Response>((answer, fail) => {
      calls.push({ path: String(url).split("/").at(-1)!, signal: init?.signal, answer });
      init?.signal?.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")));
    }),
  );
  return calls;
}
const run = () => compareRuntime.getSnapshot()!.current;
const settled = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  installSnapshot(makeSnapshot(MODELS.map((id) => makeModel({ id, contextWindow: 200_000, maxOutput: 16_000, routes: [{ provider: "openrouter", model: `x/${id}:free` }] }))));
});

afterEach(() => {
  resetSnapshot();
  compareRuntime.close();
  vi.unstubAllGlobals();
});

describe("stopping a comparison", () => {
  it("ends it whatever it was doing, and starts nothing after it", async () => {
    const calls = server();
    await compareRuntime.start({ config: config(), env: ENV, incognito: true });
    await settled();
    const before = calls.length;
    expect(before).toBeGreaterThan(0);
    compareRuntime.stopAll();
    calls.forEach((c) => c.answer(Response.json({})));
    await settled();
    expect(calls).toHaveLength(before);
    expect(run().lanes.some((l) => l.status === "queued" || l.status === "streaming")).toBe(false);
    expect(Object.values(run().stages).every((s) => s.status === "done" || s.status === "skipped")).toBe(true);
  });

  it("asks the models soon, even when reading the question takes long", async () => {
    vi.useFakeTimers();
    try {
      const calls = server();
      await compareRuntime.start({ config: config(), env: ENV, incognito: true });
      await vi.advanceTimersByTimeAsync(100);
      expect(calls.map((c) => c.path)).toEqual(["brief"]);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(calls.map((c) => c.path)).toEqual(["brief", "lanes", "lanes"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a late reply of the one before out of the next", async () => {
    const calls = server();
    await compareRuntime.start({ config: config("First"), env: ENV, incognito: true });
    await settled();
    const late = [...calls];
    expect(late.length).toBeGreaterThan(0);
    await compareRuntime.start({ config: config("Second"), env: ENV, incognito: true });
    late.forEach((c) => c.answer(Response.json({ brief: { task: "First", shape: "answer", rubric: { criteria: [], groundRules: [] }, researchQueries: [] } })));
    await settled();
    expect(run().config.question).toBe("Second");
    expect(run().brief?.task).not.toBe("First");
  });

  it("keeps what was written, and puts it together when asked", async () => {
    const calls = server();
    await compareRuntime.start({ config: config(), env: ENV, incognito: true });
    await settled();
    calls.find((c) => c.path === "brief")?.answer(Response.json({ brief: { task: "Why?", shape: "answer", rubric: { criteria: [], groundRules: [] }, researchQueries: [] } }));
    await settled();
    const lanes = calls.filter((c) => c.path === "lanes");
    expect(lanes).toHaveLength(2);
    const said = MODELS.map((id) => ({ type: "lane_delta", id, text: "Because." }));
    lanes[0].answer(new Response(said.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } }));
    await vi.waitFor(() => expect(run().lanes.every((l) => l.text)).toBe(true));
    compareRuntime.stopAll();
    expect(run().lanes.map((l) => l.text)).toEqual(["Because.", "Because."]);
    expect(calls.some((c) => c.path === "synthesize")).toBe(false);
    void compareRuntime.merge();
    await vi.waitFor(() => expect(calls.some((c) => c.path === "synthesize")).toBe(true));
  });
});

it("lets another model merge when the first takes too long", async () => {
  installSnapshot(makeSnapshot([...MODELS, "judge"].map((id) => makeModel({ id, contextWindow: 200_000, maxOutput: 16_000, capabilities: { structuredOutput: true } as never, routes: [{ provider: "openrouter", model: `x/${id}:free` }] }))));
  vi.useFakeTimers();
  try {
    const calls = server();
    const bodies: string[] = [];
    const asked = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (String(url).endsWith("synthesize")) bodies.push(JSON.parse(String(init?.body)).modelId);
      return asked(url, init);
    });
    await compareRuntime.start({ config: config(), env: ENV, incognito: true });
    await vi.advanceTimersByTimeAsync(12_500);
    for (const [i, lane] of calls.filter((c) => c.path === "lanes").entries()) {
      const id = MODELS[i];
      const events = [{ type: "lane_delta", id, text: "Because." }, { type: "lane_done", id, meters: { totalMs: 1_000 - i } }];
      lane.answer(new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } }));
    }
    await vi.advanceTimersByTimeAsync(1_000);
    expect(bodies).toEqual(["judge"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toHaveLength(2);
    expect(MODELS).toContain(bodies[1]);
  } finally {
    vi.useRealTimers();
  }
});

it("asks nobody again whose answer is there", async () => {
  const calls = server();
  await compareRuntime.start({ config: config(), env: ENV, incognito: true });
  compareRuntime.stopAll();
  const inside = compareRuntime as unknown as { run: ReturnType<typeof run>; driving: boolean; takeUp: (env: typeof ENV) => void };
  inside.run = {
    ...run(),
    brief: { task: "Why?", shape: "answer", rubric: { criteria: [], groundRules: [] }, researchQueries: [] } as never,
    evidence: EMPTY_EVIDENCE,
    lanes: MODELS.map((id) => ({ ...run().lanes.find((l) => l.id === id)!, status: "done", text: "Because." })),
    stages: { brief: { status: "done" }, evidence: { status: "skipped" }, lanes: { status: "done" }, analyse: { status: "done" }, synthesis: { status: "running" } },
  };
  const before = calls.length;
  inside.takeUp(ENV);
  await vi.waitFor(() => expect(calls.slice(before).map((c) => c.path)).toContain("synthesize"));
  expect(calls.slice(before).map((c) => c.path)).not.toContain("lanes");
});
