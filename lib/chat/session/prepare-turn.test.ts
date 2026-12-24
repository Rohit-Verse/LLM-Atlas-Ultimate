import { describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/chat/types";
import { EMPTY_SNAPSHOT } from "@/lib/chat/workspace/types";
import { prepareTurn, type PrepareTurnInput, type PrepareTurnPorts, type TurnFlag } from "./prepare-turn";

const MODEL = "nemotron-3-ultra-550b";

function msg(id: string, role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role, content, createdAt: 0, ...extra } as ChatMessage;
}

function input(over: Partial<PrepareTurnInput> = {}): PrepareTurnInput {
  return {
    asstId: "a1",
    modelId: MODEL,
    path: [msg("u1", "user", "What is the capital of France?"), msg("a1", "assistant", "")],
    foldSummary: null,
    conversationId: "c1",
    settings: {
      style: "default",
      aboutYou: "",
      responseGuidance: "",
      displayName: "",
      memory: false,
      skills: false,
      webSearch: false,
      github: false,
      codeExecution: false,
      atlasTools: false,
      agenticMode: "auto",
      reasoningEffort: "off",
    },
    memItems: [],
    incognito: false,
    project: null,
    connectors: [],
    skillCount: 0,
    toolSupport: { negatives: {}, viaText: {} },
    now: 1_000_000,
    ...over,
  };
}

function ports(over: Partial<PrepareTurnPorts> = {}, flags: Partial<Record<TurnFlag, boolean>> = {}): PrepareTurnPorts {
  return {
    flag: (name) => flags[name] ?? false,
    workspaceSnapshot: async () => EMPTY_SNAPSHOT,
    bindWorkspace: vi.fn(async () => ({ files: {}, ledger: {} }) as never),
    listMemoryFiles: async () => [],
    listEnabledSkills: async () => [],
    resolveProjectContext: async () => ({ context: "", retrieved: false }),
    createExecRuntime: vi.fn(async () => ({ kind: "pyodide" }) as never),
    ...over,
  };
}

describe("prepareTurn", () => {
  it("answers the last user turn and leaves the reply being filled out of the history", async () => {
    const t = await prepareTurn(input(), ports());
    expect(t.history.map((m) => m.id)).toEqual(["u1"]);
    expect(t.lastUser?.id).toBe("u1");
    expect(t.routerMessages[0]).toMatchObject({ role: "system" });
    expect(t.routerMessages.at(-1)).toMatchObject({ role: "user" });
    expect(t.buildMode).toBe(false);
    expect(t.stores).toBeNull();
  });

  it("offers no tools when every switch is off", async () => {
    const t = await prepareTurn(input(), ports());
    expect(t.offeredDefs).toEqual([]);
    expect(t.system).not.toContain("Tools you can call");
  });

  it("shapes a voice turn for listening, and leaves a typed one alone", async () => {
    const spoken = await prepareTurn(input({ voice: true }), ports());
    expect(spoken.system).toContain("This turn will be spoken aloud");
    const typed = await prepareTurn(input(), ports());
    expect(typed.system).not.toContain("This turn will be spoken aloud");
  });

  it("ends the request on a hidden user message when given a follow-up", async () => {
    const t = await prepareTurn(input({ followUp: "Review the answer above." }), ports());
    expect(t.routerMessages.at(-1)).toEqual({ role: "user", content: "Review the answer above." });
    const plain = await prepareTurn(input(), ports());
    expect(plain.routerMessages.at(-1)?.content).not.toBe("Review the answer above.");
  });

  it("offers web search, and indexes it in the prompt, when the switch is on", async () => {
    const t = await prepareTurn(
      input({ settings: { ...input().settings, webSearch: true } }),
      ports(),
    );
    expect(t.offeredDefs.map((d) => d.function.name)).toContain("web_search");
  });

  it("asks for the text protocol on a model that took its tools through the prompt", async () => {
    const native = await prepareTurn(input(), ports());
    expect(native.toolProtocol).toBeUndefined();
    const learned = await prepareTurn(
      input({ toolSupport: { negatives: {}, viaText: { [MODEL]: 999_000 } } }),
      ports(),
    );
    expect(learned.toolProtocol).toBe("text");
  });

  it("puts a plan step on the system prompt, not into the thread", async () => {
    const t = await prepareTurn(input({ resumeInstruction: "Now write styles.css only." }), ports());
    expect(t.system.endsWith("Now write styles.css only.")).toBe(true);
    expect(t.routerMessages.filter((m) => m.role === "user")).toHaveLength(1);
  });

  it("detects a build, binds the workspace and widens the budget", async () => {
    const bind = vi.fn(async () => ({ files: {}, ledger: {} }) as never);
    const plain = await prepareTurn(input(), ports());
    const t = await prepareTurn(
      input({
        path: [
          msg("u1", "user", "Build me a landing page for a coffee shop with index.html and styles.css"),
          msg("a1", "assistant", ""),
        ],
      }),
      ports({ bindWorkspace: bind }),
    );
    expect(t.buildMode).toBe(true);
    expect(bind).toHaveBeenCalledWith("c1");
    expect(t.offeredDefs.map((d) => d.function.name)).toContain("workspace");
    expect(t.budget.limits.maxRounds).toBeGreaterThan(plain.budget.limits.maxRounds);
  });

  it("answers in one go when the person set it so", async () => {
    const t = await prepareTurn(
      input({
        settings: { ...input().settings, agenticMode: "off" },
        path: [msg("u1", "user", "Build me a landing page with index.html"), msg("a1", "assistant", "")],
      }),
      ports(),
    );
    expect(t.buildMode).toBe(false);
  });

  it("never enters build mode without a conversation to keep the files in", async () => {
    const t = await prepareTurn(
      input({ conversationId: "", settings: { ...input().settings, agenticMode: "always" } }),
      ports(),
    );
    expect(t.buildMode).toBe(false);
    expect(t.stores).toBeNull();
  });

  it("starts the interpreter only when code execution is on", async () => {
    const create = vi.fn(async () => ({ kind: "pyodide" }) as never);
    const off = { ...input().settings, codeExecution: false };
    await prepareTurn(input({ settings: off }), ports({ createExecRuntime: create }));
    expect(create).not.toHaveBeenCalled();
    const on = { ...input().settings, codeExecution: true };
    const t = await prepareTurn(input({ settings: on }), ports({ createExecRuntime: create }));
    expect(create).toHaveBeenCalled();
    expect(t.exec).toBeDefined();
    expect(t.offeredDefs.map((d) => d.function.name)).toContain("run_python");
  });

  it("does not fail the turn when a context store throws", async () => {
    const t = await prepareTurn(
      input({ settings: { ...input().settings, memory: true, skills: true } }),
      ports({
        listMemoryFiles: async () => {
          throw new Error("idb closed");
        },
        listEnabledSkills: async () => {
          throw new Error("idb closed");
        },
        workspaceSnapshot: async () => {
          throw new Error("idb closed");
        },
      }),
    );
    expect(t.system.length).toBeGreaterThan(0);
  });

  it("recalls memories into the prompt only when memory is on", async () => {
    const memItems = [{ id: "m1", content: "Lives in Paris and loves France trivia", createdAt: 0 }] as never;
    const off = await prepareTurn(input({ memItems }), ports());
    expect(off.system).not.toContain("loves France trivia");
    const on = await prepareTurn(
      input({ memItems, settings: { ...input().settings, memory: true } }),
      ports(),
    );
    expect(on.system).toContain("loves France trivia");
  });

  it("answers a question about a page from the page", async () => {
    const adopt = vi.fn(async () => {});
    const files = [{ conversationId: "c1", path: "/workspace/index.html", content: "<h1>v2</h1>", updatedAt: 1 }];
    const t = await prepareTurn(
      input({
        path: [
          msg("u1", "user", "A page, please"),
          msg("a1", "assistant", '```html path="index.html"\n<h1>v1</h1>\n```'),
          msg("u2", "user", "What does the heading say?"),
          msg("a2", "assistant", ""),
        ],
        asstId: "a2",
        openFile: "index.html",
      }),
      ports({ adoptFiles: adopt, workspaceSnapshot: async () => ({ files, tasks: [] }) }),
    );
    expect(adopt).toHaveBeenCalledWith("c1");
    expect(t.system).toContain("The text of index.html as it is now:\n```\n<h1>v2</h1>");
    // What the page used to be is not left for the model to edit.
    expect(JSON.stringify(t.routerMessages)).not.toContain("<h1>v1</h1>");
    // Not a build, but it may still change the file.
    expect(t.buildMode).toBe(false);
    expect(t.stores).not.toBeNull();
    expect(t.toolAvailability.hasFiles).toBe(true);
  });

  it("passes reasoning effort through unless it is off", async () => {
    expect((await prepareTurn(input(), ports())).reasoningEffort).toBeUndefined();
    const t = await prepareTurn(
      input({ settings: { ...input().settings, reasoningEffort: "high" } }),
      ports(),
    );
    expect(t.reasoningEffort).toBe("high");
  });
});
