import { describe, expect, it } from "vitest";
import { conversationIdFromPath, conversationPath } from "@/components/chat/use-conversation-url";

describe("conversation URLs", () => {
  it("reads the id from /chat/<id>", () => {
    expect(conversationIdFromPath("/chat/abc-123")).toBe("abc-123");
    expect(conversationIdFromPath("/chat/abc-123/")).toBe("abc-123");
  });

  it("finds no id on /chat, deeper paths or other routes", () => {
    expect(conversationIdFromPath("/chat")).toBeUndefined();
    expect(conversationIdFromPath("/chat/a/b")).toBeUndefined();
    expect(conversationIdFromPath("/code/abc")).toBeUndefined();
    expect(conversationIdFromPath(null)).toBeUndefined();
  });

  it("round-trips an id through its path", () => {
    expect(conversationIdFromPath(conversationPath("a b/c"))).toBe("a b/c");
    expect(conversationPath(null)).toBe("/chat");
  });
});
