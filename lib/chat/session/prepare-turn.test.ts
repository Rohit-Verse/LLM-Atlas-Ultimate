import { describe, expect, it, vi } from "vitest";
import { byokModels } from "@/lib/catalog";
import type { ChatMessage } from "@/lib/chat/types";
import { EMPTY_SNAPSHOT, type WorkspaceTask } from "@/lib/chat/workspace/types";
import type { Skill } from "@/lib/skills/parse";
import { builtinSkills } from "@/lib/skills/registry";
import { prepareTurn, type PrepareTurnInput, type PrepareTurnPorts } from "./prepare-turn";

const MODEL = "nemotron-3-ultra-550b";
const PAID = byokModels()[0].id;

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
    toolSupport: { negatives: {}, viaText: {} },
    now: 1_000_000,
    ...over,
  };
}

function ports(over: Partial<PrepareTurnPorts> = {}): PrepareTurnPorts {
  return {
    workspaceSnapshot: async () => EMPTY_SNAPSHOT,
    bindWorkspace: vi.fn(async () => ({ files: {}, ledger: {} }) as never),
    listMemoryFiles: async () => [],
    listEnabledSkills: async () => [],
    projectFiles: async () => ({ files: [], code: [] }),
    pythonFor: vi.fn(async () => ({ kind: "pyodide" }) as never),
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

  it("gives the sources of earlier answers numbers that hold in this turn", async () => {
    const page = (n: number) => ({ title: `Page ${n}`, url: `https://${n}.example`, snippet: "s" });
    const t = await prepareTurn(
      input({
        path: [
          { id: "u1", role: "user" as const, content: "What is new?", createdAt: 1 },
          { id: "r1", role: "assistant" as const, content: "This [1] and that [2].", sources: [page(1), page(2)], createdAt: 2 },
          { id: "u2", role: "user" as const, content: "And elsewhere?", createdAt: 3 },
          { id: "r2", role: "assistant" as const, content: "Also this [1].", sources: [page(3)], createdAt: 4 },
          { id: "u3", role: "user" as const, content: "Thanks. Which was the best?", createdAt: 5 },
        ],
        searchSources: [page(2), page(9)],
      }),
      ports(),
    );
    const said = t.routerMessages.filter((m) => m.role === "assistant").map((m) => m.content);
    // What was searched for this turn comes first: page 2 is [1], page 9 is [2].
    expect(said).toEqual(["This [3] and that [1].", "Also this [4]."]);
    expect(t.system).toContain("[3] Page 1 — https://1.example");
    expect(t.system).toContain("[4] Page 3 — https://3.example");
    expect(JSON.stringify(t.routerMessages)).toContain("[2] Page 9 — https://9.example");
    expect(t.cited.list.map((s) => s.title)).toEqual(["Page 2", "Page 9", "Page 1", "Page 3"]);
    expect(t.cited.found.map((s) => s.title)).toEqual(["Page 2", "Page 9"]);
  });

  it("keeps the numbers a reply has given when it is carried on", async () => {
    const page = (n: number) => ({ title: `Page ${n}`, url: `https://${n}.example`, snippet: "s" });
    const t = await prepareTurn(input({ carriedSources: [page(7), page(8)], searchSources: [page(8), page(9)] }), ports());
    expect(t.cited.list.map((s) => s.title)).toEqual(["Page 7", "Page 8", "Page 9"]);
    expect(JSON.stringify(t.routerMessages)).toContain("[2] Page 8 — https://8.example");
  });

  it("lets a build ask only when nobody said what it is about", async () => {
    const settings = { ...input().settings, webSearch: true };
    const asks = async (content: string) =>
      (await prepareTurn(input({ settings, path: [{ id: "u1", role: "user" as const, content, createdAt: 1 }] }), ports())).offeredDefs.some((d) => d.function.name === "ask_user");
    expect(await asks("Build me a landing page for a coffee shop")).toBe(false);
    expect(await asks("Build me a website")).toBe(true);
    expect(await asks("Plan a trip to Lisbon with me")).toBe(true);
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
    await prepareTurn(input({ settings: off }), ports({ pythonFor: create }));
    expect(create).not.toHaveBeenCalled();
    const on = { ...input().settings, codeExecution: true };
    const t = await prepareTurn(input({ settings: on }), ports({ pythonFor: create }));
    expect(create).toHaveBeenCalled();
    expect(t.exec).toBeDefined();
    expect(t.offeredDefs.map((d) => d.function.name)).toContain("run_python");
  });

  it("offers Python for making something only when that takes it", async () => {
    const on = { ...input().settings, codeExecution: true, webSearch: true };
    const offers = async (content: string, over: object = {}) =>
      (await prepareTurn(input({ settings: on, path: [{ id: "u1", role: "user" as const, content, createdAt: 1, ...over }] }), ports())).offeredDefs.some((d) => d.function.name === "run_python");
    expect(await offers("Build me a landing page for a coffee shop")).toBe(false);
    expect(await offers("Create an Excel spreadsheet of my monthly budget")).toBe(true);
    expect(await offers("Build a page from this", { attachments: [{ id: "a", kind: "csv", name: "sales.csv" }] })).toBe(true);
    // Not making anything: a sum is a sum.
    expect(await offers("What is 17 to the power of 9?")).toBe(true);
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

  it("offers the memory tool only when that is what the message is about, or notes were left out", async () => {
    const on = { ...input().settings, memory: true, webSearch: true };
    const ask = async (content: string, notes: string[] = []) =>
      (await prepareTurn(input({ settings: on, path: [{ id: "u1", role: "user" as const, content, createdAt: 1 }] }), ports({ listMemoryFiles: async () => notes.map((text, i) => ({ path: `/memories/${i}.md`, text, updatedAt: 1 })) }))) ;
    const has = (t: Awaited<ReturnType<typeof prepareTurn>>) => t.offeredDefs.some((d) => d.function.name === "memory");
    const plain = await ask("How tall is Mount Everest?", ["Prefers metric units."]);
    expect(has(plain)).toBe(false);
    expect(plain.system).toContain("Prefers metric units.");
    expect(has(await ask("How tall is Mount Everest?", ["x".repeat(5_000)]))).toBe(true);
    expect(has(await ask("What do you know about me?"))).toBe(true);
    // It is saved already, word for word.
    expect(has(await ask("Remember that I prefer metric units"))).toBe(false);
    expect(has(await ask("Remember that I moved, and forget my old address"))).toBe(true);
  });

  it("recalls memories into the prompt only when memory is on", async () => {
    const path = [{ id: "u1", role: "user" as const, content: "Remember that I prefer metric units.", createdAt: 1 }];
    const saved = async (o: object) => (await prepareTurn(input({ path, ...o }), ports())).system.includes('saved already: "I prefer metric units."');
    expect(await saved({ settings: { ...input().settings, memory: true } })).toBe(true);
    expect(await saved({ settings: { ...input().settings, memory: true }, incognito: true })).toBe(false);
    expect(await saved({})).toBe(false);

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
    expect(adopt).toHaveBeenCalledWith("c1", undefined);
    expect(t.system).toContain("The text of index.html as it is now:\n```\n<h1>v2</h1>");
    // What the page used to be is not left for the model to edit.
    expect(JSON.stringify(t.routerMessages)).not.toContain("<h1>v1</h1>");
    // Not a build, but it may still change the file.
    expect(t.buildMode).toBe(false);
    expect(t.stores).not.toBeNull();
    expect(t.toolAvailability.hasFiles).toBe(true);
  });

  it("keeps a checklist for work with steps, not for a question", async () => {
    const offered = (t: Awaited<ReturnType<typeof prepareTurn>>) => t.offeredDefs.map((d) => d.function.name);
    const web = { ...input().settings, webSearch: true };
    const question = offered(await prepareTurn(input({ settings: web }), ports()));
    expect(question).toContain("ask_user");
    expect(question).not.toContain("todo_write");
    expect(offered(await prepareTurn(input({ settings: { ...web, agenticMode: "always" } }), ports()))).toContain("todo_write");

    const build = async (content: string, tasks: WorkspaceTask[] = []) => {
      const t = await prepareTurn(
        input({ settings: web, path: [{ id: "u1", role: "user" as const, content, createdAt: 1 }] }),
        ports({ workspaceSnapshot: async () => ({ files: [], tasks }) }),
      );
      expect(t.buildMode).toBe(true);
      // The prompt never speaks of a tool that is not there.
      expect(t.system.includes("list the steps first with `todo_write`")).toBe(offered(t).includes("todo_write"));
      return offered(t).includes("todo_write");
    };
    expect(await build("Build me a landing page for a coffee shop")).toBe(false);
    expect(await build("Build a complete booking app with accounts, a calendar, reminders and an export")).toBe(true);
    const task = (status: WorkspaceTask["status"]): WorkspaceTask => ({ id: "t1", conversationId: "c1", title: "Add the menu", status, order: 0 });
    expect(await build("Build the rest of the landing page", [task("pending")])).toBe(true);
    expect(await build("Build the rest of the landing page", [task("done")])).toBe(false);
  });

  it("looks things up and names a skill only where that helps", async () => {
    const settings = { ...input().settings, webSearch: true, skills: true };
    const mine: Skill = { ...builtinSkills()[0], id: "house-style", name: "House style", description: "Use for every text.", source: "user" };
    const turn = async (content: string, over: Partial<PrepareTurnInput> = {}, skills = builtinSkills()) => {
      const t = await prepareTurn(input({ settings, path: [msg("u1", "user", content)], ...over }), ports({ listEnabledSkills: async () => skills }));
      return { system: t.system, names: t.offeredDefs.map((d) => d.function.name) };
    };
    const counter = await turn("Make a web page with a number and a button that adds 1 to it.");
    expect(counter.names.filter((n) => /web|skill/.test(n))).toEqual([]);
    expect(counter.system).not.toContain("Code review");
    // A page that has to be true, a question, and a model somebody pays for.
    expect((await turn("Build a page about volcanoes")).names).toEqual(expect.arrayContaining(["web_search", "web_fetch"]));
    expect((await turn("Why is the sky blue?")).names).toContain("web_search");
    expect((await turn("Build a landing page for a bakery", { modelId: PAID })).names).toContain("web_search");
    // A skill that fits, one that is asked for, and the person's own at any time.
    expect((await turn("Review this function for me")).system).toContain("code-review");
    expect((await turn('Use the "Data visualisation" skill: sales by month')).names).toContain("skill");
    expect((await turn("Build a landing page for a bakery", {}, [...builtinSkills(), mine])).system).toMatch(/house-style(?![\s\S]*code-review)/);
  });

  it("lets a free model think for as long as the work or the person asks for", async () => {
    const tokens = async (settings: Partial<ReturnType<typeof input>["settings"]>) => (await prepareTurn(input({ settings: { ...input().settings, ...settings } }), ports())).thinkingTokens;
    // A plain question gets its answer at once.
    expect(await tokens({})).toBe(0);
    expect(await tokens({ codeExecution: true, webSearch: true, atlasTools: true })).toBe(0);
    expect(await tokens({ agenticMode: "always" })).toBeGreaterThan(0);
    expect(await tokens({ reasoningEffort: "low" })).toBeGreaterThan(0);
    expect(await tokens({ reasoningEffort: "high" })).toBeUndefined();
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
