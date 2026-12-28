import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What the model does in Code, one list of events for each time it is asked. */
const rounds: object[][] = [];
const asked: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] }[] = [];
vi.mock("@/lib/sse-client", async (real) => ({
  ...(await real<object>()),
  postSSE: (_url: string, body: (typeof asked)[number]) => {
    // The name of the task is asked for on the side.
    const aside = String(body.messages[0].content).startsWith("You name conversations");
    if (!aside) asked.push(structuredClone({ messages: body.messages, tools: body.tools }));
    const events = (!aside && rounds.shift()) || [{ type: "delta", text: "Done." }, { type: "done", finishReason: "stop" }];
    return (async function* () {
      yield* events;
    })();
  },
}));

const startNew = vi.fn();
vi.mock("@/components/workbench/use-go", () => ({ useGo: () => ({ go: vi.fn(), startNew }) }));

import { fireEvent, render, screen } from "@testing-library/react";
import { HandoffCard } from "@/components/handoff/handoff-card";
import { chatRepo } from "@/lib/chat/repo";
import type { ChatMessage } from "@/lib/chat/types";
import { keepFile } from "@/lib/chat/workspace/sync";
import { codeSessions } from "@/lib/code/sessions";
import { addProjectFiles } from "@/lib/projects/actions";
import { useChatStore } from "@/lib/store/chat-store";
import { useCodeStore } from "@/lib/store/code-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { followHandoffs, settleHandoff } from "./report";
import { taskAsText } from "./to-chat";
import { handOver } from "./to-code";

const say = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: crypto.randomUUID(), role, content, createdAt: Date.now(), ...extra });
const PAGE = "<!doctype html><title>Bakery</title><h1>Bakery</h1>";
const text = (name: string, content: string): ChatMessage["attachments"] => [
  { id: name, name, kind: "text", mime: "text/plain", size: content.length, text: content, file: Object.assign(new Blob([content]), { text: async () => content, arrayBuffer: async () => new TextEncoder().encode(content).buffer }) },
];

/** What the workspace does with a hand-over, without its screen. */
async function takeOver(request: string, h: Awaited<ReturnType<ReturnType<typeof handOver>>>) {
  const code = useCodeStore.getState();
  await code.boot(h.projectId, "new");
  code.clearConversation();
  const moved = await useCodeStore.getState().bringIn(h.files);
  await useCodeStore.getState().runTask(request, {}, { context: h.context, from: h.from });
  return moved;
}

async function aChat() {
  const store = useChatStore.getState();
  store.newChat();
  const id = await store.ensureConversation("Make a page for my bakery");
  await store.addMessage(say("user", "Make a page for my bakery", { attachments: [...text("menu.txt", "Rye 4.20")!, ...text("hours.txt", "Closed on Mondays")!] }), true, id);
  await store.addMessage(say("assistant", `Here it is.\n\n\`\`\`html index.html\n${PAGE}\n\`\`\`\n`), true, id);
  // As a turn does when it is over.
  await keepFile(id, { path: "index.html", code: PAGE, messageId: useChatStore.getState().messages.at(-1)!.id });
  return id;
}

beforeEach(() => {
  rounds.length = 0;
  asked.length = 0;
  // Files are kept in memory here: there is no Node in a test.
  vi.stubGlobal("crossOriginIsolated", false);
  useCodeStore.setState({ modelId: "nemotron-3-ultra-550b", mode: "auto", verify: "off" } as never);
  followHandoffs();
});

describe("a chat that goes on in Code", { timeout: 30_000 }, () => {
  it("arrives with its files, its page and what was said, and is told how it ended", async () => {
    const chat = await aChat();
    rounds.push(
      [{ type: "tool_call", id: "t1", index: 0, name: "write_file", arguments: JSON.stringify({ path: "menu.html", content: "<h1>Menu</h1>" }) }, { type: "done", finishReason: "tool_calls" }],
      [{ type: "delta", text: "The menu has its own page now." }, { type: "done", finishReason: "stop" }],
    );
    const h = await handOver(chat, "Give the menu its own page")();
    expect(h.files.map((f) => f.path).sort()).toEqual([".atlas/chats/make-a-page-for-my-bakery.md", "hours.txt", "index.html", "menu.txt"]);
    const waiting = useChatStore.getState().messages.at(-1)!;
    expect(waiting.handoff).toEqual({ projectId: h.projectId, state: "working" });

    expect(await takeOver("Give the menu its own page", h)).toEqual([]);
    const code = useCodeStore.getState();
    expect(await code.readCurrent("index.html")).toContain("<h1>Bakery</h1>");
    expect(await code.readCurrent("hours.txt")).toBe("Closed on Mondays");
    const first = asked[0].messages.at(-1)!.content as string;
    expect(first).toMatch(/^Give the menu its own page/);
    expect(first).toContain("Person: Make a page for my bakery");
    expect(first).not.toContain("<!doctype html>");
    // The person sees what they wrote and nothing else.
    expect(code.trace.find((e) => e.kind === "user")).toMatchObject({ text: "Give the menu its own page" });

    await vi.waitFor(() => expect(useChatStore.getState().messages.at(-1)!.handoff?.state).toBe("done"));
    const told = useChatStore.getState().messages.at(-1)!;
    expect(told.content).toBe("The menu has its own page now.");
    expect(told.handoff).toMatchObject({ taskId: code.sessionId, changed: ["menu.html"] });
    expect((await codeSessions.list(h.projectId))[0].from).toMatchObject({ chat });
    // Both are in one project from here on.
    expect(useChatStore.getState().conversations.find((c) => c.id === chat)?.projectId).toBe(h.projectId);
  });

  it("replaces nothing the project already had", async () => {
    const chat = await aChat();
    const h = await handOver(chat, "Go on")();
    await takeOver("Go on", h);
    await useCodeStore.getState().bringIn([{ path: "index.html", data: "changed since" }]);
    expect(await useCodeStore.getState().readCurrent("index.html")).toContain("Bakery");
    expect(await useCodeStore.getState().readCurrent("from-chat/index.html")).toBe("changed since");
  });

  it("tells a chat that is not open any more", async () => {
    const chat = await aChat();
    const h = await handOver(chat, "Go on")();
    useChatStore.getState().newChat();
    await takeOver("Go on", h);
    await vi.waitFor(async () => {
      const kept = (await (await chatRepo()).listMessages(chat)).find((m) => m.id === h.from.message);
      expect(kept).toMatchObject({ content: "Done.", handoff: { state: "done" } });
    });
  });

  it("does not say “working” for ever when the page was closed in between", async () => {
    const chat = await aChat();
    await handOver(chat, "Go on")();
    await settleHandoff(chat, useChatStore.getState().messages.at(-1)!);
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: "The work in Atlas Code did not begin.", handoff: { state: "stopped" } });
  });

  it("offers one that never began again, with what was asked", async () => {
    const chat = await aChat();
    await handOver(chat, "Go on")();
    await settleHandoff(chat, useChatStore.getState().messages.at(-1)!);
    render(<HandoffCard message={useChatStore.getState().messages.at(-1)!} chatId={chat} />);
    fireEvent.click(screen.getByRole("button", { name: /Not begun in Code.*Start/ }));
    expect(startNew).toHaveBeenCalledWith("code", "Go on", { handOver: expect.any(Function) });
  });

  it("is told about in Chat again, with what it changed", async () => {
    const chat = await aChat();
    rounds.push(
      [{ type: "tool_call", id: "t1", index: 0, name: "write_file", arguments: JSON.stringify({ path: "a.txt", content: "one\n" }) }, { type: "done", finishReason: "tool_calls" }],
      [{ type: "delta", text: "Wrote it." }, { type: "done", finishReason: "stop" }],
    );
    await takeOver("Write a.txt", await handOver(chat, "Write a.txt")());
    const s = useCodeStore.getState();
    const said = taskAsText("Write a.txt", s.trace, s.reviewFiles());
    expect(said).toContain("Person: Write a.txt");
    expect(said).toContain("Atlas Code: Wrote it.");
    expect(said).toContain("+one");
  });
});

describe("a project in Code", { timeout: 30_000 }, () => {
  it("shapes the task: its instructions, notes, files, and who it is for", async () => {
    const id = useProjectsStore.getState().create("Bakery");
    useProjectsStore.getState().update(id, { instructions: "Plain CSS only." });
    const long = `${"Nothing here.\n".repeat(20_000)}The oven is called Berta.\n`;
    await addProjectFiles(id, [Object.assign(new File([long], "log.txt"), { arrayBuffer: async () => new TextEncoder().encode(long).buffer })]);
    useSettingsStore.setState({ aboutYou: "I am colour-blind." });
    const h = await import("@/lib/projects/actions");
    await h.codeFor(id);
    await useCodeStore.getState().boot(id, "new");
    await useCodeStore.getState().runTask("Remember that prices are in euros", {});
    const system = asked[0].messages[0].content as string;
    expect(system).toContain("Plain CSS only.");
    expect(system).toContain("- prices are in euros");
    expect(system).toContain("I am colour-blind.");
    expect(system).toContain("- log.txt (");
    expect(asked[0].tools?.map((t) => t.function.name)).toEqual(expect.arrayContaining(["search_documents", "read_document"]));
    expect(asked[0].tools?.map((t) => t.function.name)).not.toContain("atlas_catalog");
  });
});
