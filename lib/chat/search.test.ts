import { describe, expect, it, vi } from "vitest";
import type { ChatMessage, Conversation } from "@/lib/chat/types";
import { queryTerms, rankConversations, searchChats, snippetAround } from "./search";

const conv = (id: string, title: string, updatedAt = 0, extra: Partial<Conversation> = {}) =>
  ({ id, title, updatedAt, createdAt: 0, ...extra }) as Conversation;
const msg = (id: string, content: string, extra: Partial<ChatMessage> = {}) =>
  ({ id, role: "assistant", content, createdAt: 0, ...extra }) as ChatMessage;

describe("queryTerms", () => {
  it("lower-cases, drops one-letter words and keeps tech tokens whole", () => {
    expect(queryTerms("How does C++ and node.js handle a TCP")).toEqual([
      "how",
      "does",
      "c++",
      "and",
      "node.js",
      "handle",
      "tcp",
    ]);
  });
});

describe("snippetAround", () => {
  it("cuts at word boundaries with ellipses", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron";
    const s = snippetAround(text, text.indexOf("theta"), 5, 15);
    expect(s).toContain("theta");
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("rankConversations", () => {
  const convs = [
    conv("a", "Trip ideas", 3),
    conv("b", "TCP congestion control", 1),
    conv("c", "Cooking", 2),
    conv("t", "Temporary", 9, { temporary: true }),
  ];
  const messages: Record<string, ChatMessage[]> = {
    a: [msg("a1", "Kyoto in spring; the cherry blossoms peak in early April.")],
    b: [msg("b1", "Slow start doubles the congestion window every round trip.")],
    c: [msg("c1", "Bake the sourdough at 250C. The window of the oven fogs up.")],
    t: [msg("t1", "congestion window, but in a temporary chat")],
  };

  it("finds conversations by message text, not only by title", () => {
    const hits = rankConversations("cherry blossoms", convs, (id) => messages[id]);
    expect(hits.map((h) => h.conversationId)).toEqual(["a"]);
    expect(hits[0].snippet).toContain("cherry blossoms");
    expect(hits[0].messageId).toBe("a1");
  });

  it("requires every word, and ranks title matches first", () => {
    const hits = rankConversations("congestion window", convs, (id) => messages[id]);
    expect(hits.map((h) => h.conversationId)).toEqual(["b"]);
    // Equal text matches: the title decides.
    const titled = rankConversations("congestion", convs, (id) => messages[id]);
    expect(titled[0].conversationId).toBe("b");
    // Equal scores: the more recent conversation first.
    const tie = rankConversations("window", convs, (id) => messages[id]);
    expect(tie.map((h) => h.conversationId)).toEqual(["c", "b"]);
  });

  it("never returns temporary chats or failed replies", () => {
    expect(rankConversations("temporary chat", convs, (id) => messages[id])).toEqual([]);
    const failed = rankConversations("boom", [conv("x", "X")], () => [msg("x1", "boom", { error: true })]);
    expect(failed).toEqual([]);
  });

  it("matches a title with no messages loaded", () => {
    const hits = rankConversations("cooking", convs, () => undefined);
    expect(hits.map((h) => h.conversationId)).toEqual(["c"]);
    expect(hits[0].snippet).toBe("");
  });
});

describe("searchChats", () => {
  it("reads each conversation once until it changes", async () => {
    const load = vi.fn(async (id: string) => [msg(`${id}1`, "gradient descent notes")]);
    const list = [conv("p", "Notes", 1)];
    await searchChats("gradient", list, load);
    await searchChats("descent", list, load);
    expect(load).toHaveBeenCalledTimes(1);
    await searchChats("gradient", [conv("p", "Notes", 2)], load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("plain-text matching", () => {
  it("matches through markdown and shows the snippet without it", () => {
    const hits = rankConversations(
      "fast retransmit",
      [conv("t", "TCP", 1)],
      () => [
        msg(
          "t1",
          "**TCP** manages how fast a sender transmits.\n\n" +
            "Many more words here to push the phrase well away from the start of the message text.\n\n" +
            "- **Fast Retransmit** — on three duplicate ACKs, resend at once.",
        ),
      ],
    );
    expect(hits[0].snippet).toContain("Fast Retransmit");
    expect(hits[0].snippet).not.toContain("**");
  });
});
