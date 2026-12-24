import { describe, expect, it } from "vitest";
import { BY_PERSON, replyAsTold } from "./told";
import type { ChatMessage } from "./types";

const reply = (over: Partial<ChatMessage>): ChatMessage => ({ id: "r", role: "assistant", content: "", createdAt: 0, ...over });

describe("an earlier reply as the model is told of it", () => {
  it("is its answer when it came to an end", () => {
    expect(replyAsTold(reply({ content: "Paris.\n" }))).toBe("Paris.");
  });

  it("says where it was stopped, and is never empty", () => {
    expect(replyAsTold(reply({ content: "The first half", stopReason: BY_PERSON }))).toBe("The first half\n\n(The person stopped this reply here.)");
    expect(replyAsTold(reply({ stopReason: BY_PERSON }))).toBe("(The person stopped this reply here.)");
    expect(replyAsTold(reply({ content: "Half", cutShort: "The connection was lost." }))).toMatch(/^Half\n\n\(This reply ended here/);
    expect(replyAsTold(reply({ content: "Half", stoppedBy: "Stopped at $1.", stopReason: "cost" }))).toMatch(/ended here/);
    expect(replyAsTold(reply({}))).toBe("(Nothing was written.)");
  });

  it("keeps the plan somebody said yes to", () => {
    const told = replyAsTold(reply({ plan: "1. Write index.html", stopReason: BY_PERSON }));
    expect(told).toContain("said yes to this plan:\n1. Write index.html)");
    expect(told).toContain("stopped this reply");
  });

  it("does not hand on an error as something that was said", () => {
    expect(replyAsTold(reply({ error: true, content: "None of the free models is answering right now." }))).toBe("(This could not be answered.)");
  });
});
