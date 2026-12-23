import { describe, expect, it } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import { cleanTitle, generateTitle } from "./title";

describe("cleanTitle", () => {
  it.each([
    ["TCP Congestion Control Explained", "TCP Congestion Control Explained"],
    ['"Planning a Kyoto Trip"', "Planning a Kyoto Trip"],
    ["Title: Rust Lifetimes Basics.", "Rust Lifetimes Basics"],
    ["**Sourdough Starter Troubleshooting**", "Sourdough Starter Troubleshooting"],
    ["# React Hooks Bug\nThis title captures the topic.", "React Hooks Bug"],
    ["<think>The user asks about tax.</think>\nIndian Income Tax Basics", "Indian Income Tax Basics"],
  ])("%j → %j", (raw, want) => {
    expect(cleanTitle(raw)).toBe(want);
  });

  it("rejects an empty answer and a model that wrote a paragraph instead", () => {
    expect(cleanTitle("   \n ")).toBeNull();
    expect(
      cleanTitle("Sure! Here is a title that I think captures the essence of what you asked about today"),
    ).toBeNull();
  });

  it("clips a long title", () => {
    const t = cleanTitle("Supercalifragilisticexpialidocious Antidisestablishmentarianism Pneumonoultramicroscopic")!;
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.endsWith("…")).toBe(true);
  });
});

describe("generateTitle", () => {
  const post = (events: WireEvent[]) => (body: Record<string, unknown>) => {
    void body;
    return (async function* () {
      for (const e of events) yield e;
    })();
  };

  it("returns the cleaned title from the stream", async () => {
    const t = await generateTitle(
      post([
        { type: "reasoning", text: "thinking" },
        { type: "delta", text: '"How TCP ' },
        { type: "delta", text: 'Avoids Congestion"' },
        { type: "done" },
      ]),
      "m",
      "How does TCP congestion control work?",
      "TCP manages…",
    );
    expect(t).toBe("How TCP Avoids Congestion");
  });

  it("returns null on a route error or a thrown request", async () => {
    expect(await generateTitle(post([{ type: "error", message: "x" }]), "m", "q", "a")).toBeNull();
    const boom = () =>
      // eslint-disable-next-line require-yield -- it fails before it says anything
      (async function* (): AsyncIterable<WireEvent> {
        throw new Error("network");
      })();
    expect(await generateTitle(boom, "m", "q", "a")).toBeNull();
  });
});
