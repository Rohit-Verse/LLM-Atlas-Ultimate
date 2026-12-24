import { describe, expect, it } from "vitest";
import type { PendingApproval } from "@/lib/mcp/approval";
import { describeChatApproval } from "./approval-text";

const call = (over: Partial<PendingApproval>): PendingApproval => ({
  toolName: "mcp__gmail__sendMessage",
  connectorId: "gmail",
  connectorName: "Gmail",
  tool: "sendMessage",
  description: "Send a message",
  args: '{\n  "to": "anna@example.com",\n  "cc": "",\n  "reply_to_id": 7\n}',
  ...over,
});
const atlas = (toolName: string, args: object) => call({ surface: "atlas", toolName, tool: toolName, connectorId: "atlas", connectorName: "Atlas", description: "Open a page", args: JSON.stringify(args) });

describe("describeChatApproval", () => {
  it("quotes a connector's tool and lists what it was given", () => {
    expect(describeChatApproval(call({}))).toMatchObject({
      title: "Use “Send message” in Gmail?",
      detail: "To: anna@example.com\nReply to id: 7",
      note: "This acts on your real account.",
    });
  });

  it("passes a server's claim on as a claim", () => {
    expect(describeChatApproval(call({ readOnlyHint: true })).note).toBe("Gmail says this only reads. It uses your real account.");
  });

  it("shows arguments it cannot take apart as they came", () => {
    expect(describeChatApproval(call({ args: '{"a": 1\n…truncated (9000 chars)' })).detail).toContain("truncated");
    expect(describeChatApproval(call({ args: "(no arguments)" })).detail).toBeUndefined();
  });

  it("says in words what Atlas itself wants to do", () => {
    expect(describeChatApproval(atlas("atlas_open", { module: "cost", reason: "The sum is there" }))).toMatchObject({ title: "Open the Cost page?", note: "The sum is there" });
    expect(describeChatApproval(atlas("atlas_prompt", { command: "save", prompt_id: "review", title: "Code review", body: "Review this" }))).toMatchObject({
      title: "Save “Code review” to your prompts?",
      detail: "Review this",
    });
  });
});
