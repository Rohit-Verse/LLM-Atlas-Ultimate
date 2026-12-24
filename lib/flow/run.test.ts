import { describe, expect, it } from "vitest";
import { after, canJoin, columns, describeFlow, EXAMPLES, join, layout, readFlow, without, type Flow } from "./graph";
import { runFlow, verdict, type StepInput, type Work } from "./run";
import { promptFor } from "./work";

const flow: Flow = {
  steps: [
    { id: "q", kind: "question", title: "Q", text: "What is it?" },
    { id: "a", kind: "step", title: "A", text: "find" },
    { id: "b", kind: "step", title: "B", text: "find" },
    { id: "w", kind: "step", title: "W", text: "write" },
    { id: "c", kind: "check", title: "C", text: "check" },
    { id: "z", kind: "step", title: "Z", text: "translate" },
  ],
  links: [["q", "a"], ["q", "b"], ["a", "w"], ["b", "w"], ["w", "c"], ["c", "z"]],
};
const run = (work: Work, o: Partial<Parameters<typeof runFlow>[1]> = {}, f = flow) => runFlow(f, { work, signal: new AbortController().signal, onChange: () => {}, ...o });
const says = (text: string) => ({ text, parts: [] });

describe("the shape of a flow", () => {
  it("puts a step after everything it reads", () => {
    expect(columns(flow)).toEqual([["q"], ["a", "b"], ["w"], ["c"], ["z"]]);
  });
  it("never lets a circle in", () => {
    expect(canJoin(flow, "z", "a")).toBe(false);
    expect(canJoin(flow, "a", "a")).toBe(false);
    expect(canJoin(flow, "a", "q")).toBe(false);
    expect(canJoin(flow, "a", "c")).toBe(true);
    expect(join(flow, "z", "a")).toBe(flow);
  });
  it("closes the gap when a step is removed", () => {
    expect(without(flow, "w").links).toEqual([["q", "a"], ["q", "b"], ["c", "z"], ["a", "c"], ["b", "c"]]);
    expect([...after(flow, "w")]).toEqual(["c", "z"]);
  });
  it.each([335, 700, 1000, 1400])("keeps every step inside and apart at %i px", (w) => {
    for (const f of [flow, ...EXAMPLES.map((e) => e.flow)]) {
      const l = layout(f, w);
      const spots = Object.values(l.at);
      for (const p of spots) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + l.stepWidth).toBeLessThanOrEqual(l.width);
        expect(p.y + 58).toBeLessThanOrEqual(l.height);
        for (const q of spots) if (p !== q) expect(Math.abs(p.x - q.x) >= l.stepWidth || Math.abs(p.y - q.y) >= 58).toBe(true);
      }
    }
  });
  it("reads its own file, and refuses what is not one", () => {
    expect(readFlow(JSON.stringify(flow))).toEqual(flow);
    expect(readFlow('{"nodes":[]}')).toBeNull();
    expect(readFlow("no")).toBeNull();
    expect(readFlow(JSON.stringify({ ...flow, links: [...flow.links, ["z", "a"]] }))!.links).toEqual(flow.links);
  });
});

describe("running", () => {
  it("runs what does not depend on each other at the same time", async () => {
    let now = 0;
    let most = 0;
    const order: string[] = [];
    const all = await run(async (s) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      order.push(s.id);
      return says(s.kind === "check" ? "APPROVED. Good." : `${s.id} done`);
    });
    expect(most).toBe(2);
    expect(order).toEqual(["a", "b", "w", "c", "z"]);
    expect(Object.values(all).every((r) => r.status === "done")).toBe(true);
  });

  it("gives a step what it reads and the question, and hands on the checked work", async () => {
    const got: Record<string, StepInput[]> = {};
    await run(async (s, inputs) => {
      got[s.id] = inputs;
      return says(s.kind === "check" ? "APPROVED. Fine." : `work of ${s.id}`);
    });
    expect(got.w.map((i) => i.text)).toEqual(["What is it?", "work of a", "work of b"]);
    expect(got.w[0].asked).toBe(true);
    expect(got.z.map((i) => i.text)).toEqual(["What is it?", "work of w"]);
  });

  it("has the work done again once when the check sends it back", async () => {
    const tries: (string | undefined)[] = [];
    const all = await run(async (s, inputs, o) => {
      if (s.id === "w") tries.push(o.objections);
      if (s.kind === "check") return says(inputs.at(-1)!.text === "better" ? "APPROVED. Now it is." : "REDO: the price is missing");
      return says(s.id === "w" && o.objections ? "better" : "first");
    });
    expect(tries).toEqual([undefined, "the price is missing"]);
    expect(all.c).toMatchObject({ status: "done", text: "Now it is.", passes: "better" });
    expect(all.w.again).toBe(true);
    expect(all.z.status).toBe("done");
  });

  it("stops behind a check that is still not satisfied", async () => {
    const all = await run(async (s) => says(s.kind === "check" ? "REDO. No." : "x"));
    expect(all.c.status).toBe("failed");
    expect(all.z.status).toBe("skipped");
  });

  it("skips what depends on a failed step, and nothing else", async () => {
    const all = await run(async (s) => {
      if (s.id === "a") throw new Error("offline");
      return says("ok");
    });
    expect(all.a).toMatchObject({ status: "failed", error: "offline" });
    expect(all.b.status).toBe("done");
    expect([all.w.status, all.c.status, all.z.status]).toEqual(["skipped", "skipped", "skipped"]);
  });

  it("keeps what is there when it starts from the middle", async () => {
    const first = await run(async (s) => says(s.kind === "check" ? "APPROVED" : s.id));
    const done: string[] = [];
    const { q, a, b } = first;
    await run(async (s) => (done.push(s.id), says(s.kind === "check" ? "APPROVED" : "new")), { kept: { q, a, b } });
    expect(done).toEqual(["w", "c", "z"]);
  });

  it("ends at once when it is stopped", async () => {
    const ctrl = new AbortController();
    const all = await run(
      async (s) => {
        if (s.id === "b") ctrl.abort();
        await new Promise((r) => setTimeout(r, 1));
        return says("half");
      },
      { signal: ctrl.signal },
    );
    expect([all.a.status, all.w.status, all.z.status]).toEqual(["stopped", "stopped", "stopped"]);
  });

  it("asks for the question first", async () => {
    const all = await run(async () => says("x"), {}, { ...flow, steps: flow.steps.map((s) => (s.id === "q" ? { ...s, text: " " } : s)) });
    expect(all.q.error).toBe("Write the question first.");
    expect(all.a.status).toBe("skipped");
  });
});

describe("a flow in words", () => {
  it("names every step, what it is told and what it reads", () => {
    for (const { name, flow } of EXAMPLES) {
      const text = describeFlow(name, flow);
      for (const s of flow.steps) expect(text).toContain(s.title);
      expect(text.match(/^## \d+\./gm)).toHaveLength(flow.steps.length);
      for (const [from] of flow.links) expect(text).toContain(`“${flow.steps.find((s) => s.id === from)!.title}”`);
    }
  });
});

describe("what a check says", () => {
  it.each([
    ["APPROVED. All there.", true, "All there."],
    ["**Redo**: two numbers are wrong", false, "two numbers are wrong"],
    ["I looked at it.\nREDO\nNo link.", false, "No link."],
    ["It is quite good", false, "It is quite good"],
  ])("%s", (text, ok, why) => expect(verdict(text)).toEqual({ ok, why }));
});

describe("what a step is told", () => {
  it("puts the instruction last, after the objections", () => {
    const p = promptFor({ id: "w", kind: "step", title: "Writer", text: "Be short." }, [{ title: "Q", text: "Why?", asked: true }, { title: "A", text: "Because." }], "too long");
    expect(p.user.indexOf("The person asked")).toBe(0);
    expect(p.user.trim().endsWith("Be short.")).toBe(true);
    expect(p.user).toContain("too long");
    expect(promptFor({ id: "c", kind: "check", title: "C", text: "" }, []).system).toContain("APPROVED or REDO");
  });
});
