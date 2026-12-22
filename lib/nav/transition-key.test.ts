import { describe, expect, it } from "vitest";
import { transitionKey } from "./transition-key";

describe("transitionKey", () => {
  it("keeps one key across every conversation address", () => {
    expect(transitionKey("/chat")).toBe("/chat");
    expect(transitionKey("/chat/abc")).toBe("/chat");
  });
  it("still fades between other pages", () => {
    expect(transitionKey("/news")).toBe("/news");
    expect(transitionKey("/news/123")).toBe("/news/123");
    expect(transitionKey("/chatter")).toBe("/chatter");
  });
});
