import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { chatRepo } from "@/lib/chat/repo";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { keepFile } from "@/lib/chat/workspace/sync";
import type { ChatMessage, Conversation } from "@/lib/chat/types";
import { useChatStore } from "./chat-store";
import { setIncognito } from "@/lib/chat/incognito";

const chat = () => useChatStore.getState();
const stored = async (id: string): Promise<Conversation> => {
  const repo = await chatRepo();
  const conversation: Conversation = { id, title: id, pinned: false, createdAt: 1, updatedAt: 1 };
  await repo.createConversation({ id, title: id });
  const messages: ChatMessage[] = [
    { id: `${id}-u`, role: "user", content: "Hello", createdAt: 1, parentId: null },
    { id: `${id}-a`, role: "assistant", content: "Hi.", createdAt: 2, parentId: `${id}-u` },
  ];
  for (const m of messages) await repo.addMessage(id, m);
  return conversation;
};

beforeEach(() => {
  setIncognito(false);
  chat().newChat();
});

describe("opening a chat", () => {
  it("says which one is being read, until it is there", async () => {
    useChatStore.setState({ conversations: [await stored("one")] });
    const opening = chat().select("one");
    expect(chat().reading).toBe("one");
    expect(chat().messages).toEqual([]);
    await opening;
    expect(chat().reading).toBeNull();
    expect(chat().messages.map((m) => m.content)).toEqual(["Hello", "Hi."]);
  });
});

describe("a copy of a chat", () => {
  it("has everything up to that message, under its own ids", async () => {
    useChatStore.setState({ conversations: [await stored("two")] });
    await chat().select("two");
    const id = await chat().forkConversation("two-a");
    expect(id).toBeTruthy();
    expect(chat().activeId).toBe(id);
    expect(chat().messages.map((m) => m.content)).toEqual(["Hello", "Hi."]);
    expect(chat().messages.some((m) => m.id.startsWith("two-"))).toBe(false);
    expect(chat().conversations.find((c) => c.id === id)?.temporary).toBeFalsy();
  });

  it("has its files as they were at that message", async () => {
    useChatStore.setState({ conversations: [await stored("files")] });
    await keepFile("files", { path: "index.html", code: "then", messageId: "files-a" });
    await keepFile("files", { path: "index.html", code: "later", messageId: "files-b" });
    await chat().select("files");
    const id = await chat().forkConversation("files-a");
    expect((await workspaceSnapshot(id!)).files.map((f) => f.content)).toEqual(["then"]);
  });

  it("can be of its files alone, as they are now", async () => {
    useChatStore.setState({ conversations: [{ ...(await stored("made")), title: "Tip calculator" }] });
    await keepFile("made", { path: "index.html", code: "page" });
    const id = await chat().startFromFiles("made");
    expect(chat()).toMatchObject({ activeId: id, messages: [] });
    expect(chat().conversations[0].title).toBe("Tip calculator (copy)");
    expect((await workspaceSnapshot(id!)).files.map((f) => f.content)).toEqual(["page"]);
    expect(await chat().startFromFiles("nothing by that name")).toBeNull();
  });

  it("made in a temporary chat goes away with it", async () => {
    useChatStore.setState({ conversations: [await stored("three")] });
    await chat().select("three");
    setIncognito(true);
    const id = await chat().forkConversation("three-a");
    expect(chat().conversations.find((c) => c.id === id)?.temporary).toBe(true);
    chat().dropTemporary();
    expect(chat().conversations.map((c) => c.id)).toEqual(["three"]);
  });
});
