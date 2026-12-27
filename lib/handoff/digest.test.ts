import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@/lib/chat/types";
import type { TraceEvent } from "@/lib/engine/types";
import { digestOf } from "./digest";
import { outcomeOf } from "./outcome";

const m = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: content.slice(0, 8), role, content, createdAt: 1, ...extra });

describe("digestOf", () => {
  it("keeps the first wish and the last words when there is no room for all", () => {
    const long = Array.from({ length: 30 }, (_, i) => m(i % 2 ? "assistant" : "user", `Message ${i}. ${"word ".repeat(200)}`));
    const text = digestOf(long, { most: 6_000 });
    expect(text).toMatch(/^Person: Message 0\./);
    expect(text).toContain("Atlas: Message 29.");
    expect(text).toMatch(/\(… \d+ messages left out here\)/);
    expect(text.length).toBeLessThan(6_100);
  });

  it("leaves out the code of files, and keeps a command", () => {
    const text = digestOf([m("user", "Build it"), m("assistant", "Here:\n```tsx app.tsx\nexport default 1\n```\nRun it with\n```\nnpm start\n```")]);
    expect(text).not.toContain("export default");
    expect(text).toContain("npm start");
  });

  it("says nothing of an answer that failed", () => {
    expect(digestOf([m("user", "Hi"), m("assistant", "No key.", { error: true })])).toBe("Person: Hi");
  });

  it("is empty for an empty chat", () => expect(digestOf([])).toBe(""));
});

describe("outcomeOf", () => {
  const e = (x: object) => ({ seq: 1, ts: 1, id: "x", ...x }) as unknown as TraceEvent;
  const user = e({ kind: "user", text: "Go" });
  const report = e({ kind: "report", report: {} });

  it("takes the last thing said in the last turn", () => {
    const o = outcomeOf([user, e({ kind: "assistant", text: "First" }), report, user, e({ kind: "assistant", text: "Second" }), report]);
    expect(o).toEqual({ state: "done", text: "Second", changed: [] });
  });

  it("tells stopped from failed", () => {
    expect(outcomeOf([user, e({ kind: "assistant", text: "Half" }), e({ kind: "system", text: "Stopped.", tone: "info" })]).state).toBe("stopped");
    expect(outcomeOf([user, e({ kind: "system", text: "No key.", tone: "error" })])).toMatchObject({ state: "failed", text: "No key." });
  });
});
