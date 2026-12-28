import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import type { ChatMessage } from "@/lib/chat/types";

type Body = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
/** What the model says to this. Set by each test. */
let model: (last: string, signal: AbortSignal, body: Body) => AsyncIterable<WireEvent> | WireEvent[];
const { tryOut } = vi.hoisted(() => ({ tryOut: vi.fn() }));
vi.mock("@/lib/sse-client", async (original) => ({
  ...(await original<object>()),
  postSSE: async function* (_url: string, body: Body, signal: AbortSignal) {
    const said = String(body.messages.at(-1)?.content);
    if (String(body.messages[0].content).startsWith("You name conversations")) yield { type: "delta", text: "A good title" };
    else if (body.messages.length === 2 && /remember/i.test(String(body.messages[0].content)) && !/You are/.test(String(body.messages[0].content))) yield { type: "delta", text: "[]" };
    else yield* model(said, signal, body);
    yield { type: "done", finishReason: "stop" };
  },
}));
vi.mock("@/lib/hooks/use-route-env", () => ({ getRouteEnv: async () => null }));
vi.mock("@/lib/hooks/use-quota", () => ({ refreshQuota: () => {} }));
vi.mock("@/lib/chat/artifact-verify-browser", () => ({ verifyArtifactInBrowser: tryOut }));

import { filesNow, freshStores } from "@/lib/chat/__fixtures__/chat-harness";
import { triageArtifactErrors } from "@/lib/chat/artifact-verify";
import { resetAgentDb } from "@/lib/agent-db";
import { enqueue, useQueueStore } from "@/lib/chat/queue";
import { answerAsk, useAsksStore } from "@/lib/chat/session/asks";
import { activePath, treeFromList } from "@/lib/chat/tree";
import { useChatStore } from "@/lib/store/chat-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { NO_CONVERSATION, useChatRunStore } from "./run-store";
import { carryOn, editUser, isOccupied, nextInLine, regenerate, send, sendNow, setTurnContext, stop, watchChat, type TurnContext } from "./turns";

const MODEL = "nemotron-3-ultra-550b";
/** What trying a page out comes to. */
const tried = (...errors: string[]) => ({ ...triageArtifactErrors(errors.map((message) => ({ message, kind: "error" }) as never)), ran: true, elapsedMs: 1 });
const text = (t: string): WireEvent => ({ type: "delta", text: t });
const page = (script: string) => `\`\`\`html path="index.html"\n<!DOCTYPE html>\n<html><head><title>Page</title></head><body><script>${script}</script></body></html>\n\`\`\`\n`;
const store = () => useChatStore.getState();
const tell = vi.fn();
const speak = vi.fn();
const context = (): TurnContext => ({
  activeModelId: MODEL,
  keyHeaders: {},
  needsKey: () => false,
  openKeyDialog: () => {},
  toolSupport: { negatives: {}, viaText: {} },
  recordToolsUnsupported: () => {},
  recordToolsViaText: () => {},
  memItems: [],
  addMemory: () => {},
  incognito: false,
  project: null,
  pendingProjectId: null,
  clearPendingProject: () => {},
  connectors: [],
  refreshFiles: () => {},
  refreshProduced: () => {},
  foldSummary: { current: null },
  compact: async () => false,
  stopSummary: () => {},
  clearFoldNotice: () => {},
  contextUsage: () => 0,
  atlasPorts: { current: {} as never },
  search: async () => ({ sources: [] }),
  speak,
  tell,
});

let leave: (() => void) | undefined;
/** The person opens a chat, or a new one. */
async function look(chat: string | null): Promise<void> {
  if (chat) await store().select(chat);
  else store().newChat();
  const key = chat ?? NO_CONVERSATION;
  leave?.();
  setTurnContext(key, context());
  leave = watchChat(key);
}
/** The first message of a new chat, whose screen then gets its address. */
function first(said: string) {
  const over = send(null, said, []);
  const id = store().activeId!;
  leave?.();
  setTurnContext(id, context());
  leave = watchChat(id);
  return { id, over };
}
/** An answer that never ends, unless somebody presses Stop. */
const endless = async function* (signal: AbortSignal): AsyncIterable<WireEvent> {
  yield text("Some words");
  await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const idle = (chat: string) => vi.waitFor(() => expect(isOccupied(chat)).toBe(false), 4_000);
/** What is saved of a chat, one under the other. */
const saved = async (chat: string): Promise<ChatMessage[]> => activePath(treeFromList(await store().loadMessages(chat)));
const lines = async (chat: string) => (await saved(chat)).map((m) => `${m.role[0]}: ${m.content}`);
/** Something that is waited for, and what lets it go. */
function gate() {
  let go!: () => void;
  const until = new Promise<void>((r) => (go = r));
  return { until, go };
}

beforeEach(() => {
  freshStores();
  resetAgentDb();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", { location: { origin: "http://atlas.test" }, dispatchEvent: () => true });
  leave = undefined;
  tell.mockReset();
  speak.mockReset();
  tryOut.mockReset().mockResolvedValue(tried());
  useChatStore.setState({ conversations: [], activeId: null, elsewhere: {}, hydrated: true, reading: null });
  store().newChat();
  useChatRunStore.setState({ running: {}, meters: {}, clocks: {}, progress: {}, side: {} });
  useQueueStore.setState({ lines: {} });
  useAsksStore.setState({ waiting: {} });
  useSettingsStore.setState({ memory: false, skills: false, webSearch: false, atlasTools: false, codeExecution: false, agenticMode: "auto", planMode: false, voiceAutoRead: false });
  model = (last) => [text(`Answer to ${last}`)];
});

describe("a chat somebody walks away from", () => {
  it("gets its answer and its name, and says that it is ready", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* () {
      yield text("Half of ");
      await until;
      yield text("the answer.");
    };
    const { id, over } = first("How do tides work?");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Half of "));
    await look(null);
    expect(store().messages).toEqual([]);
    go();
    await over;
    expect(store()).toMatchObject({ activeId: null, messages: [], elsewhere: {} });
    expect(await lines(id)).toEqual(["u: How do tides work?", "a: Half of the answer."]);
    await vi.waitFor(() => expect(store().conversations.find((c) => c.id === id)?.title).toBe("A good title"));
    expect(tell).toHaveBeenCalledExactlyOnceWith(id, "ready");
  });

  it("is there as it is now when they come back, and says nothing when they are", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* () {
      yield text("One, ");
      await until;
      yield text("two.");
    };
    const { id, over } = first("Count");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("One, "));
    await look(null);
    const back = look(id);
    // At once: nothing had to be read.
    expect(store().messages.map((m) => m.content)).toEqual(["Count", "One, "]);
    await back;
    go();
    await over;
    expect(store().messages.at(-1)).toMatchObject({ content: "One, two.", streamState: undefined });
    expect(tell).not.toHaveBeenCalled();
  });

  it("has what was typed ahead sent, one after the other", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* (last) {
      if (last === "One") await until;
      yield text(`Answer to ${last}`);
    };
    const { id } = first("One");
    enqueue(id, "Two");
    enqueue(id, "Three");
    await look(null);
    go();
    await idle(id);
    expect(await lines(id)).toEqual(["u: One", "a: Answer to One", "u: Two", "a: Answer to Two", "u: Three", "a: Answer to Three"]);
    // One line of messages, each under the one before.
    const all = await saved(id);
    expect(all.map((m) => m.parentId)).toEqual([null, ...all.slice(0, -1).map((m) => m.id)]);
    expect(store().conversations.find((c) => c.id === id)?.activeLeafId).toBe(all.at(-1)!.id);
    expect(tell).toHaveBeenCalledExactlyOnceWith(id, "ready");
  });

  it("has its page tried out and mended", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* (last) {
      if (last.startsWith("Build")) {
        yield text("Here it is.\n\n");
        await until;
        yield text(page("count()"));
      } else yield text(page("let n = 0"));
    };
    tryOut.mockResolvedValueOnce(tried("ReferenceError: count is not defined"));
    const { id, over } = first("Build a web page that counts");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toContain("Here"));
    await look(null);
    go();
    await over;
    expect(tryOut).toHaveBeenCalledTimes(2);
    expect((await filesNow(id))["index.html"]).toContain("let n = 0");
    expect(tell).toHaveBeenCalledExactlyOnceWith(id, "ready");
  });

  it("asks where they are, and goes on with their answer", async () => {
    await look(null);
    const { until, go } = gate();
    let asked = 0;
    model = async function* () {
      await until;
      if (!asked++) yield { type: "tool_call", id: "t1", name: "ask_user", arguments: JSON.stringify({ question: "Which one?" }) };
      else yield text("The red one it is.");
    };
    useSettingsStore.setState({ webSearch: true });
    const { id, over } = first("Pick one");
    await look(null);
    go();
    await vi.waitFor(() => expect(useAsksStore.getState().waiting[id]).toHaveLength(1));
    expect(tell).toHaveBeenLastCalledWith(id, "asks");
    const open = useAsksStore.getState().waiting[id][0];
    if (open.kind === "question") answerAsk(id, open, "Red");
    await over;
    expect((await lines(id)).at(-1)).toBe("a: The red one it is.");
  });

  it("leaves nothing behind when it is deleted", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* () {
      yield text("Some");
      await until;
      yield text(" more");
    };
    const { id, over } = first("Hello");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Some"));
    await look(null);
    stop(id);
    await store().remove(id);
    go();
    await over;
    expect(await saved(id)).toEqual([]);
    expect(store().elsewhere).toEqual({});
    expect(tell).not.toHaveBeenCalled();
  });

  it("does not read its answer aloud", async () => {
    useSettingsStore.setState({ voiceAutoRead: true });
    await look(null);
    const { until, go } = gate();
    model = async function* () {
      await until;
      yield text("Quiet.");
    };
    const { over } = first("Hello");
    await look(null);
    go();
    await over;
    expect(speak).not.toHaveBeenCalled();
    model = () => [text("Loud.")];
    await first("Hello again").over;
    expect(speak).toHaveBeenCalledWith(expect.any(String), "Loud.");
  });
});

describe("two chats at once", () => {
  it("each keep to their own", async () => {
    await look(null);
    const one = gate();
    model = async function* (last) {
      if (last === "First chat") await one.until;
      yield text(`Answer to ${last}`);
    };
    const a = first("First chat");
    await look(null);
    const b = first("Second chat");
    await b.over;
    expect(isOccupied(a.id)).toBe(true);
    one.go();
    await a.over;
    expect(store().activeId).toBe(b.id);
    expect(store().messages.map((m) => m.content)).toEqual(["Second chat", "Answer to Second chat"]);
    expect(await lines(a.id)).toEqual(["u: First chat", "a: Answer to First chat"]);
  });
});

describe("stopping", () => {
  /** Says something, and then nothing until it is stopped. */
  it("keeps what was written, tries nothing out, and holds what waits", async () => {
    await look(null);
    model = (_, signal) => endless(signal);
    const { id, over } = first("Build a web page");
    enqueue(id, "And then this");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Some words"));
    stop(id);
    await over;
    expect(await lines(id)).toEqual(["u: Build a web page", "a: Some words"]);
    expect(tryOut).not.toHaveBeenCalled();
    expect(useQueueStore.getState().lines[id]).toMatchObject({ held: true, items: [{ text: "And then this" }] });
  });

  it("is said to the model with the next message, which goes on with the same thing", async () => {
    await look(null);
    model = (_, signal) => endless(signal);
    const { id, over } = first("Build a web page that counts");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Some words"));
    stop(id);
    await over;
    expect(store().messages.at(-1)).toMatchObject({ stopReason: "person", streamState: undefined });
    let body: Body | undefined;
    model = (_, _signal, b) => {
      body ??= b;
      return [text(page("let n = 0"))];
    };
    await send(id, "Use blue for it", []);
    expect(body!.messages.slice(1).map((m) => m.content)).toEqual(["Build a web page that counts", "Some words\n\n(The person stopped this reply here.)", "Use blue for it"]);
    expect(body!.messages[0].content).toContain("This turn makes something");
    expect((await filesNow(id))["index.html"]).toContain("let n = 0");
  });

  it("happens when a message that waits is wanted now", async () => {
    await look(null);
    model = (last, signal) => (last === "One" ? endless(signal) : [text(`Answer to ${last}`)]);
    const { id } = first("One");
    enqueue(id, "Two");
    enqueue(id, "Three");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Some words"));
    await sendNow(id, useQueueStore.getState().lines[id].items[1].id);
    await idle(id);
    expect(await lines(id)).toEqual(["u: One", "a: Some words", "u: Three", "a: Answer to Three", "u: Two", "a: Answer to Two"]);
  });
});

describe("a new chat", () => {
  it("has its name as soon as the answer shows what it is about", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* () {
      yield text("The moon pulls at the sea. ".repeat(20));
      await until;
    };
    const { over } = first("Please help me with something I have been wondering about");
    await vi.waitFor(() => expect(store().conversations[0].title).toBe("A good title"));
    go();
    await over;
  });

  it("begins with what was written on the start screen without a connection", async () => {
    await look(null);
    enqueue(NO_CONVERSATION, "Written on a train", []);
    nextInLine(NO_CONVERSATION);
    await vi.waitFor(() => expect(store().conversations).toHaveLength(1));
    const id = store().conversations[0].id;
    await idle(id);
    expect(await lines(id)).toEqual(["u: Written on a train", "a: Answer to Written on a train"]);
  });

  it("is not named after an answer that failed", async () => {
    await look(null);
    model = () => [{ type: "error", message: "It broke." }];
    const { over } = first("Hello");
    await over;
    await wait(5);
    expect(store().conversations[0].title).toBe("Hello");
  });
});

describe("a second go", () => {
  it("answers beside the first answer, and does not name the chat again", async () => {
    await look(null);
    const { id, over } = first("Hello");
    await over;
    await vi.waitFor(() => expect(store().conversations[0].title).toBe("A good title"));
    await store().rename(id, "My name for it");
    model = () => [text("Another")];
    await regenerate(id, store().messages.at(-1)!.id);
    expect(store().messages.map((m) => m.content)).toEqual(["Hello", "Another"]);
    expect((await store().loadMessages(id)).map((m) => m.content).sort()).toEqual(["Another", "Answer to Hello", "Hello"]);
    expect(store().conversations[0].title).toBe("My name for it");
  });

  it("keeps the name somebody gave while the answer was written, also when it is carried on", async () => {
    await look(null);
    model = (_, signal) => endless(signal);
    const { id, over } = first("Hello");
    await vi.waitFor(() => expect(store().messages.at(-1)?.content).toBe("Some words"));
    await store().rename(id, "My name for it");
    stop(id);
    await over;
    model = () => [text(" and more, ".repeat(40))];
    await carryOn(id, store().messages.at(-1)!.id);
    await wait(5);
    expect(store().conversations[0].title).toBe("My name for it");
  });

  it("goes on where an answer was cut off", async () => {
    await look(null);
    model = async function* () {
      yield text("The first half");
      yield { type: "error", message: "The connection broke", code: "network" } as WireEvent;
    };
    const { id, over } = first("Tell me");
    await over;
    const reply = store().messages.at(-1)!;
    expect(reply.content).toContain("The first half");
    model = () => [text(" and the second.")];
    await carryOn(id, reply.id);
    expect(store().messages).toHaveLength(2);
    expect(store().messages.at(-1)!.content).toBe("The first half and the second.");
  });

  it("waits while an answer is still being written", async () => {
    await look(null);
    const { until, go } = gate();
    model = async function* (last) {
      if (last === "Hello") await until;
      yield text(`Answer to ${last}`);
    };
    const { id } = first("Hello");
    const question = store().messages[0]?.id ?? "";
    await regenerate(id, question);
    await editUser(id, question, "Bye");
    await send(id, "One more thing", []);
    go();
    await idle(id);
    expect(await lines(id)).toEqual(["u: Hello", "a: Answer to Hello", "u: One more thing", "a: Answer to One more thing"]);
  });
});

describe("plan first", () => {
  const PLAN = `Goal: a page that counts, which also works on a phone.

1. Write index.html with a number, a button that adds one and a button that starts again.
2. Remember the number between visits.
3. Try both buttons, and reload the page once.

At the end there is one page to open, and I will have pressed every button in it.`;

  it("makes nothing before the yes, whatever the model begins with, and all of it after", async () => {
    useSettingsStore.setState({ planMode: true });
    const asked: { system: string; last: string; tools: string[] }[] = [];
    const rest = vi.fn();
    model = async function* (last, _signal, body) {
      asked.push({ system: String(body.messages[0].content), last, tools: (body.tools ?? []).map((t) => t.function.name) });
      if (asked.length === 1) {
        yield text("On it.\n\n");
        yield text(page("count()").slice(0, 60));
        // Nobody is listening any more.
        rest();
        yield text(page("count()").slice(60));
      } else if (asked.length === 2) yield text(PLAN);
      else yield text(`${page("let n = 0")}The page is ready.`);
    };
    await look(null);
    const { id, over } = first("Build a web page that counts");
    await vi.waitFor(() => expect(useAsksStore.getState().waiting[id]).toHaveLength(1));

    expect(asked[0].system).toContain("write no file and no code");
    expect(asked[0].system).not.toContain("path=");
    expect(asked[0].tools).toContain("exit_plan_mode");
    expect(asked[0].tools).not.toContain("todo_write");
    expect(rest).not.toHaveBeenCalled();
    expect(asked[1].last).toContain("Write the plan now");
    expect(asked[1].tools).toEqual([]);
    expect(await filesNow(id)).toEqual({});
    expect(JSON.stringify(store().messages.at(-1))).not.toContain("On it.");

    const open = useAsksStore.getState().waiting[id][0];
    expect(open).toMatchObject({ kind: "plan", plan: PLAN });
    if (open.kind === "plan") answerAsk(id, open, { approved: true });
    await over;
    expect(asked[2].system).toContain("path=");
    expect(asked[2].system).not.toContain("write no file and no code");
    expect(asked[2].tools).not.toContain("exit_plan_mode");
    expect((await filesNow(id))["index.html"]).toContain("let n = 0");
    expect(store().messages.at(-1)?.plan).toBe(PLAN);
    // As in Code, the yes ends plan mode.
    expect(useSettingsStore.getState().planMode).toBe(false);
  });

  it("keeps nothing of a model that will not write a plan", async () => {
    useSettingsStore.setState({ planMode: true });
    model = () => [text(page("count()"))];
    await look(null);
    const { id, over } = first("Build a web page that counts");
    await over;
    expect(await filesNow(id)).toEqual({});
    expect(tryOut).not.toHaveBeenCalled();
    expect(useAsksStore.getState().waiting).toEqual({});
  });
});

describe("while a page is being tried out", () => {
  /** A first answer with a page whose try-out never comes to an end. */
  const trying = async () => {
    await look(null);
    tryOut.mockReturnValue(new Promise(() => {}));
    model = (last) => [text(last.startsWith("Build") ? page("count()") : `Answer to ${last}`)];
    const { id, over } = first("Build a web page that counts");
    await vi.waitFor(() => expect(tryOut).toHaveBeenCalled());
    return { id, over };
  };

  it("another answer can be asked for, and comes at once", async () => {
    const { id, over } = await trying();
    model = () => [text("In words, then.")];
    await regenerate(id, store().messages.at(-1)!.id);
    await over;
    expect(store().messages.map((m) => m.content)).toEqual(["Build a web page that counts", "In words, then."]);
    expect(isOccupied(id)).toBe(false);
    // What the first one was found to be is of no interest any more.
    expect(useChatRunStore.getState().side[id].repair).toBeNull();
  });

  it("the question can be put differently", async () => {
    const { id } = await trying();
    await editUser(id, store().messages[0].id, "Say hello");
    expect(store().messages.map((m) => m.content)).toEqual(["Say hello", "Answer to Say hello"]);
  });

  it("what was typed ahead goes out when it is stopped and wanted now", async () => {
    const { id, over } = await trying();
    enqueue(id, "Next");
    await sendNow(id, useQueueStore.getState().lines[id].items[0].id);
    await over;
    expect((await lines(id)).slice(2)).toEqual(["u: Next", "a: Answer to Next"]);
  });

  it("stopping ends it, and nothing is said to be broken", async () => {
    const { id, over } = await trying();
    stop(id);
    await over;
    expect(useChatRunStore.getState().side[id].repair?.surviving ?? []).toEqual([]);
    expect(store().messages.at(-1)?.artifactErrors).toBeUndefined();
  });
});

describe("a message", () => {
  it("to a chat that is still being opened goes under what is there, also when they leave again", async () => {
    await look(null);
    const { id, over } = first("Hello");
    await over;
    await look(null);
    // Opened, written to and left in one breath.
    void look(id);
    await Promise.resolve();
    setTurnContext(id, context());
    const sent = send(id, "And then?", []);
    await look(null);
    await sent;
    expect(await lines(id)).toEqual(["u: Hello", "a: Answer to Hello", "u: And then?", "a: Answer to And then?"]);
    expect(store().elsewhere).toEqual({});
  });

  it("that waited before there was a chat waits in the chat it becomes", async () => {
    await look(null);
    enqueue(NO_CONVERSATION, "Second");
    const { id } = first("First");
    await idle(id);
    expect(await lines(id)).toEqual(["u: First", "a: Answer to First", "u: Second", "a: Answer to Second"]);
  });
});
