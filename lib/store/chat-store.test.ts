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

describe("the list of chats", () => {
  it("keeps the one somebody began while it was being read", async () => {
    await stored("earlier");
    useChatStore.setState({ conversations: [], hydrated: false });
    const reading = chat().init();
    const begun = await chat().ensureConversation("Hello there", "a-model");
    await reading;
    const ids = chat().conversations.map((c) => c.id);
    expect(ids).toContain("earlier");
    expect(ids.filter((id) => id === begun)).toHaveLength(1);
    expect(ids[0]).toBe(begun);
  });

  it("is read once, and not put back over what has happened since", async () => {
    await stored("gone");
    useChatStore.setState({ conversations: [], hydrated: false });
    const twice = [chat().init(), chat().init()];
    await twice[0];
    useChatStore.setState({ conversations: [] });
    await twice[1];
    expect(chat().conversations).toEqual([]);
  });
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

describe("a chat something goes on in", () => {
  const open = async () => {
    useChatStore.setState({ conversations: [await stored("busy"), await stored("other")], hydrated: true, elsewhere: {} });
    await chat().select("busy");
    return chat().keep("busy");
  };

  it("is kept when another one is opened, written to, and shown again as it is", async () => {
    const letGo = await open();
    await chat().select("other");
    expect(chat().messages.map((m) => m.id)).toEqual(["other-u", "other-a"]);
    await chat().addMessage({ id: "next", role: "user", content: "More", createdAt: 3 }, true, "busy");
    chat().patchMessage("next", { content: "Even more" }, "busy");
    // The one on screen has nothing to do with it.
    expect(chat().messages.map((m) => m.id)).toEqual(["other-u", "other-a"]);
    expect(chat().treeOf("busy")?.nodes.next).toMatchObject({ content: "Even more", parentId: "busy-a" });
    void chat().select("busy");
    expect(chat().messages.map((m) => m.content)).toEqual(["Hello", "Hi.", "Even more"]);
    expect(chat().elsewhere).toEqual({});
    letGo();
    expect(chat().messages).toHaveLength(3);
  });

  it("is there when it was left before it had been read", async () => {
    useChatStore.setState({ conversations: [await stored("early")], hydrated: true, elsewhere: {} });
    const read = chat().select("early");
    const letGo = chat().keep("early");
    chat().newChat();
    expect(chat().treeOf("early")).toBeUndefined();
    await read;
    expect(Object.keys(chat().treeOf("early")!.nodes)).toEqual(["early-u", "early-a"]);
    expect(chat().messages).toEqual([]);
    letGo();
  });

  it("is let go when the last thing in it is over", async () => {
    const one = await open();
    const two = chat().keep("busy");
    chat().newChat();
    one();
    one();
    expect(chat().treeOf("busy")).toBeDefined();
    two();
    expect(chat().treeOf("busy")).toBeUndefined();
    // Nobody holds it, so there is nothing to write to.
    await chat().addMessage({ id: "late", role: "user", content: "Late", createdAt: 9 }, true, "busy");
    expect((await chat().loadMessages("busy")).map((m) => m.id)).not.toContain("late");
  });

  it("is not kept when nothing goes on in it", async () => {
    (await open())();
    chat().newChat();
    expect(chat().elsewhere).toEqual({});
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
