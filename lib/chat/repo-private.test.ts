import { describe, it, expect, beforeEach, vi } from "vitest";
import { guardedRepo } from "./repo-private";
import { isIncognito, isPrivateChat, markSaved, markTemporary, resetIncognito, setIncognito, subscribeIncognito } from "./incognito";
import type { ChatRepo } from "./repo";
import type { ChatMessage } from "./types";

// Nothing of a temporary chat is written, whichever method would write it, and
// everything of a saved one is, also while a temporary one is open.

function msg(id: string): ChatMessage {
  return { id, role: "user", content: "hi", parentId: null, createdAt: 1 };
}

/** A repo that records every call, so "wrote nothing" is checkable. */
function spyRepo() {
  const calls: string[] = [];
  const record =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push(name);
      void args;
      return undefined as never;
    };
  const repo: ChatRepo = {
    remote: true,
    listConversations: vi.fn(async () => {
      calls.push("listConversations");
      return [
        {
          id: "c1",
          title: "saved chat",
          createdAt: 1,
          updatedAt: 2,
        },
      ];
    }),
    listMessages: vi.fn(async (id: string) => {
      calls.push("listMessages");
      return [msg(`${id}-m1`)];
    }),
    createConversation: record("createConversation"),
    updateConversation: record("updateConversation"),
    deleteConversation: record("deleteConversation"),
    addMessage: record("addMessage"),
    updateMessage: record("updateMessage"),
    updateMessages: record("updateMessages"),
  };
  return { repo, calls };
}

const WRITES = [
  "createConversation",
  "updateConversation",
  "deleteConversation",
  "addMessage",
  "updateMessage",
  "updateMessages",
] as const;

describe("guardedRepo", () => {
  beforeEach(() => {
    resetIncognito();
    setIncognito(true);
  });

  it("drops every write without reaching the underlying repo", async () => {
    const { repo, calls } = spyRepo();
    const guarded = guardedRepo(repo);

    await guarded.createConversation({ id: "c1", title: "t" });
    await guarded.updateConversation("c1", { title: "t2" });
    await guarded.deleteConversation("c1");
    await guarded.addMessage("c1", msg("m1"));
    await guarded.updateMessage("c1", "m1", { content: "edited" });
    // The batched write compaction uses. An incognito fold holds for the
    // session and touches nothing on disk — which is all an incognito
    // conversation ever gets, since a reload loses the whole thing regardless.
    await guarded.updateMessages("c1", [{ id: "m1", patch: { folded: true } }]);

    expect(calls).toEqual([]);
  });

  it("goes on writing a saved chat whose answer is still coming when a temporary one is opened", async () => {
    const { repo, calls } = spyRepo();
    markSaved(["saved"]);
    await guardedRepo(repo).addMessage("saved", msg("m1"));
    await guardedRepo(repo).updateMessage("saved", "m1", { content: "the end" });
    expect(calls).toEqual(["addMessage", "updateMessage"]);
  });

  it("writes nothing of a temporary chat that ends after the mode did", async () => {
    const { repo, calls } = spyRepo();
    markTemporary("t1");
    setIncognito(false);
    await guardedRepo(repo).updateMessage("t1", "m1", { content: "the end" });
    expect(calls).toEqual([]);
  });

  it("covers every mutating method on the ChatRepo interface", () => {
    // If a later phase adds a write to ChatRepo without teaching the wrapper
    // about it, the wrapper would forward it. This asserts the list stays whole.
    const { repo } = spyRepo();
    const guarded = guardedRepo(repo) as unknown as Record<string, unknown>;
    for (const name of WRITES) {
      expect(typeof guarded[name]).toBe("function");
      // The wrapper's own function, not the base's.
      expect(guarded[name]).not.toBe(
        (repo as unknown as Record<string, unknown>)[name],
      );
    }
  });

  it("resolves writes rather than throwing, so callers need no special case", async () => {
    const { repo } = spyRepo();
    const guarded = guardedRepo(repo);
    await expect(guarded.addMessage("c1", msg("m1"))).resolves.toBeUndefined();
  });

  it("passes reads through, so saved history stays browsable", async () => {
    const { repo, calls } = spyRepo();
    const guarded = guardedRepo(repo);

    const convs = await guarded.listConversations();
    const msgs = await guarded.listMessages("c1");

    expect(convs).toHaveLength(1);
    expect(convs[0].title).toBe("saved chat");
    expect(msgs[0].id).toBe("c1-m1");
    expect(calls).toEqual(["listConversations", "listMessages"]);
  });

  it("keeps reporting the underlying driver's remote flag", () => {
    const { repo } = spyRepo();
    expect(guardedRepo(repo).remote).toBe(true);
    expect(guardedRepo({ ...repo, remote: false }).remote).toBe(false);
  });
});

describe("whether a chat is temporary", () => {
  beforeEach(() => resetIncognito());

  it("is decided by the chat, and by the mode for one nobody spoke for", () => {
    markTemporary("t");
    markSaved(["s", "t"]);
    expect(isPrivateChat("t")).toBe(true);
    expect(isPrivateChat("unknown")).toBe(false);
    setIncognito(true);
    expect(isPrivateChat("s")).toBe(false);
    expect(isPrivateChat("unknown")).toBe(true);
  });
});

describe("incognito gate", () => {
  beforeEach(() => resetIncognito());

  it("starts off — the mode is never remembered across sessions", () => {
    expect(isIncognito()).toBe(false);
  });

  it("toggles", () => {
    setIncognito(true);
    expect(isIncognito()).toBe(true);
    setIncognito(false);
    expect(isIncognito()).toBe(false);
  });

  it("notifies subscribers only on an actual change", () => {
    const seen: boolean[] = [];
    subscribeIncognito((v) => seen.push(v));
    setIncognito(true);
    setIncognito(true); // no-op
    setIncognito(false);
    expect(seen).toEqual([true, false]);
  });

  it("stops notifying after unsubscribe", () => {
    const seen: boolean[] = [];
    const off = subscribeIncognito((v) => seen.push(v));
    setIncognito(true);
    off();
    setIncognito(false);
    expect(seen).toEqual([true]);
  });
});
