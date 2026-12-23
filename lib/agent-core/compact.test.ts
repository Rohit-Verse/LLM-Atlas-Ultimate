import { describe, expect, it } from "vitest";
import { compactConversation, summarise, transcriptText, userWords } from "./compact";
import type { LoopMessage } from "./loop";

const NOTE = "## Goal\nBuild the shop.\n## Done\nCreated src/cart.ts with add and remove, and its tests.\n## Left to do\nThe checkout page.";
const long = (n: number) => "x".repeat(n);
const history: LoopMessage[] = [
  { role: "user", content: "Build a shop. Prices are in euros, never dollars." },
  { role: "assistant", content: "", tool_calls: [{ id: "1", type: "function", function: { name: "write_file", arguments: `{"path":"src/cart.ts","content":"${long(5_000)}"}` } }] },
  { role: "tool", tool_call_id: "1", content: "Created src/cart.ts" },
  { role: "assistant", content: "The cart is done." },
  { role: "user", content: "Now the checkout." },
  { role: "assistant", content: "On it." },
];

describe("compactConversation", () => {
  it("replaces the older turns and keeps the user's words and the last turn", async () => {
    let asked = "";
    const out = await compactConversation(history, {
      ask: async (_s, u) => {
        asked = u;
        return NOTE;
      },
      maxChars: 20_000,
      facts: () => "Files changed: src/cart.ts",
    });
    expect(asked).toContain("CALL write_file");
    expect(out).toHaveLength(4);
    expect(out![0].content).toContain("never dollars");
    expect(out![0].content).toContain("Files changed: src/cart.ts");
    expect(out![2]).toEqual(history[4]);
    // Roles still alternate, or some providers refuse the request.
    expect(out!.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("changes nothing when the summary is unusable or there is nothing to shorten", async () => {
    expect(await compactConversation(history, { ask: async () => "ok", maxChars: 20_000 })).toBeNull();
    expect(await compactConversation(history.slice(4), { ask: async () => NOTE, maxChars: 20_000 })).toBeNull();
    expect(await summarise(history, { ask: () => Promise.reject(new Error("503")), maxChars: 20_000 })).toBeNull();
    await expect(
      summarise(history, { ask: () => Promise.reject(new DOMException("stop", "AbortError")), maxChars: 20_000 }),
    ).rejects.toThrow();
  });

  it("fits the transcript to the room there is", () => {
    const big: LoopMessage[] = Array.from({ length: 200 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: long(3_000) }));
    expect(transcriptText(big, 30_000).length).toBeLessThanOrEqual(30_100);
  });

  it("does not take Atlas's own notes for the user's words", () => {
    expect(userWords([{ role: "user", content: "[Atlas ran the project's checks]" }, { role: "user", content: "Hi" }])).toBe("1. Hi");
  });
});
