import { describe, expect, it, vi } from "vitest";
import { SourceBook } from "@/lib/agent-core/sources";
import { BuildBudget, limitsFor } from "@/lib/chat/build-budget";
import type { WireEvent } from "@/lib/agent-core/loop";
import type { ToolContext } from "@/lib/chat/tools";
import type { PlanDecision } from "./asks";
import { createPlanGate } from "./plan-first";
import { makeChatToolRunner, type ChatToolRunnerOptions } from "./tool-runner";

function options(over: Partial<ChatToolRunnerOptions> = {}): ChatToolRunnerOptions {
  return {
    modelId: "nemotron-3-ultra-550b",
    conversationId: "c1",
    signal: new AbortController().signal,
    turn: {
      buildMode: false,
      stores: null,
      budget: new BuildBudget(limitsFor(true)),
      exec: undefined,
      foldedContext: false,
      cited: new SourceBook(),
      attached: [],
    },
    settings: { webSearch: true, memory: false, github: false },
    project: null,
    connectors: [],
    atlas: () => undefined,
    search: async () => ({ sources: [] }),
    post: async function* () {},
    costOf: () => 0,
    toolPolicy: () => ({}),
    requestApproval: async () => true,
    ...over,
    ports: { bindWorkspace: (async () => noFiles()) as never, removeBlob: async () => {}, ...over.ports },
  };
}

const noFiles = () => ({ files: { read: async () => undefined, write: async () => {}, remove: async () => {} }, ledger: {} });

/** A fake `executeTool` that records the context each call was given. */
function recorder() {
  const calls: { name: string; ctx: ToolContext }[] = [];
  const executeTool = vi.fn(async (name: string, _args: string, ctx: ToolContext) => {
    calls.push({ name, ctx });
    return { content: `ran ${name}` };
  });
  return { calls, executeTool };
}

describe("makeChatToolRunner — the gate", () => {
  it("runs a read without asking", async () => {
    const { executeTool } = recorder();
    const ask = vi.fn(async () => true);
    const r = makeChatToolRunner(options({ requestApproval: ask, ports: { executeTool } }));
    expect((await r.runTool("web_search", "{}", "t1")).content).toBe("ran web_search");
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks before Atlas's own write tools, and runs them on yes", async () => {
    const { executeTool } = recorder();
    const ask = vi.fn(async () => true);
    const r = makeChatToolRunner(options({ requestApproval: ask, ports: { executeTool } }));
    const out = await r.runTool("atlas_open", '{"page":"/compare"}', "t1");
    expect(out.content).toBe("ran atlas_open");
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ surface: "atlas", toolName: "atlas_open", connectorName: "Atlas" }),
    );
  });

  it("returns a refusal the model can act on when the user declines", async () => {
    const { executeTool } = recorder();
    const r = makeChatToolRunner(
      options({ requestApproval: async () => false, ports: { executeTool } }),
    );
    const out = await r.runTool("atlas_open", "{}", "t1");
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/declined/);
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("refuses without asking when the policy says never", async () => {
    const { executeTool } = recorder();
    const ask = vi.fn(async () => true);
    const r = makeChatToolRunner(
      options({
        toolPolicy: () => ({ atlas_open: "never" }),
        requestApproval: ask,
        ports: { executeTool },
      }),
    );
    const out = await r.runTool("atlas_open", "{}", "t1");
    expect(out.isError).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("does not ask for a tool already behind a composer switch", async () => {
    const { executeTool } = recorder();
    const ask = vi.fn(async () => true);
    const r = makeChatToolRunner(options({ requestApproval: ask, ports: { executeTool } }));
    await r.runTool("run_python", "{}", "t1");
    expect(ask).not.toHaveBeenCalled();
  });

  it("stops if Stop was pressed while the prompt was open", async () => {
    const ctrl = new AbortController();
    const { executeTool } = recorder();
    const r = makeChatToolRunner(
      options({
        signal: ctrl.signal,
        requestApproval: async () => {
          ctrl.abort();
          return true;
        },
        ports: { executeTool },
      }),
    );
    await expect(r.runTool("atlas_open", "{}", "t1")).rejects.toThrow(/Abort/);
    expect(executeTool).not.toHaveBeenCalled();
  });
});

describe("makeChatToolRunner — what tools are given", () => {
  it("narrows later calls to a loaded skill's allowed tools", async () => {
    const { calls, executeTool } = recorder();
    const r = makeChatToolRunner(options({ ports: { executeTool } }));
    await r.runTool("skill", "{}", "t1");
    expect(calls[0].ctx.allowedTools).toBeUndefined();
    calls[0].ctx.onSkillLoaded?.({ allowedTools: ["web_search"] } as never);
    await r.runTool("web_search", "{}", "t2");
    expect(calls[1].ctx.allowedTools).toEqual(["web_search"]);
  });

  it("routes tool progress to the call it belongs to", async () => {
    const { calls, executeTool } = recorder();
    const progress = vi.fn();
    const r = makeChatToolRunner(
      options({ host: { onToolProgress: progress }, ports: { executeTool } }),
    );
    await r.runTool("run_python", "{}", "call-7");
    calls[0].ctx.onToolProgress?.("hello\n");
    expect(progress).toHaveBeenCalledWith("call-7", "hello\n");
  });

  it("saves produced bytes to the blob store and tells the host", async () => {
    const { calls, executeTool } = recorder();
    const writeBlob = vi.fn(async () => ({ ok: true as const }));
    const onBlobWritten = vi.fn();
    const r = makeChatToolRunner(
      options({ host: { onBlobWritten }, ports: { executeTool, writeBlob: writeBlob as never } }),
    );
    await r.runTool("run_python", "{}", "t1");
    await calls[0].ctx.onExecFile?.({ path: "out.xlsx", bytes: new Uint8Array([1, 2, 3]) } as never);
    expect(writeBlob).toHaveBeenCalledWith("c1", "out.xlsx", expect.any(ArrayBuffer), undefined);
    expect(onBlobWritten).toHaveBeenCalledWith(expect.objectContaining({ path: "out.xlsx", size: 3 }));
  });

  it("reports a refused blob as a tool failure rather than losing the file quietly", async () => {
    const { calls, executeTool } = recorder();
    const writeBlob = vi.fn(async () => ({ ok: false as const, reason: "too large" }));
    const r = makeChatToolRunner(options({ ports: { executeTool, writeBlob: writeBlob as never } }));
    await r.runTool("run_python", "{}", "t1");
    await expect(
      calls[0].ctx.onExecFile?.({ path: "big.bin", bytes: new Uint8Array(4) } as never),
    ).rejects.toThrow("too large");
  });

  it("writes produced text into the workspace", async () => {
    const { calls, executeTool } = recorder();
    const write = vi.fn(async () => {});
    const onWorkspaceChanged = vi.fn();
    const r = makeChatToolRunner(
      options({
        host: { onWorkspaceChanged },
        ports: {
          executeTool,
          bindWorkspace: (async () => ({ files: { ...noFiles().files, write }, ledger: {} })) as never,
        },
      }),
    );
    await r.runTool("run_python", "{}", "t1");
    await calls[0].ctx.onExecFile?.({ path: "report.md", text: "# hi" } as never);
    expect(write).toHaveBeenCalledWith(expect.stringContaining("report.md"), "# hi");
    expect(onWorkspaceChanged).toHaveBeenCalled();
  });

  it("keeps a table that is too long to be read as a file to take away", async () => {
    const { calls, executeTool } = recorder();
    const write = vi.fn(async () => {});
    const remove = vi.fn(async () => {});
    const writeBlob = vi.fn(async () => ({ ok: true as const }));
    const r = makeChatToolRunner(
      options({
        ports: {
          executeTool,
          writeBlob: writeBlob as never,
          // A shorter one of the same name was there before.
          bindWorkspace: (async () => ({ files: { read: async () => ({ text: "a" }), write, remove }, ledger: {} })) as never,
        },
      }),
    );
    await r.runTool("run_python", "{}", "t1");
    await calls[0].ctx.onExecFile?.({ path: "all.csv", text: "a,b\n".repeat(100_000) });
    expect(write).not.toHaveBeenCalled();
    expect(writeBlob).toHaveBeenCalledWith("c1", "all.csv", expect.any(ArrayBuffer), undefined);
    expect(remove).toHaveBeenCalledWith("/workspace/all.csv");
  });

  it("keeps a text whose name the other files could not have", async () => {
    const { calls, executeTool } = recorder();
    const writeBlob = vi.fn(async () => ({ ok: true as const }));
    const r = makeChatToolRunner(options({ ports: { executeTool, writeBlob: writeBlob as never } }));
    await r.runTool("run_python", "{}", "t1");
    await calls[0].ctx.onExecFile?.({ path: "Verkäufe 2026.csv", text: "a,b" });
    expect(writeBlob).toHaveBeenCalledWith("c1", "Verkäufe 2026.csv", expect.any(ArrayBuffer), undefined);
  });

  it("puts what was attached where Python finds it", async () => {
    const { calls, executeTool } = recorder();
    const attached = [{ file: { id: "a", name: "sales.csv", kind: "csv" as const, mime: "text/csv", size: 1 }, at: 5 }];
    const filesOfChat = vi.fn(async () => [{ path: "sales.csv", text: "a,b" }]);
    const o = options();
    const r = makeChatToolRunner({ ...o, turn: { ...o.turn, attached }, ports: { ...o.ports, executeTool, filesOfChat } });
    await r.runTool("run_python", "{}", "t1");
    expect(await calls[0].ctx.execMount?.()).toEqual([{ path: "sales.csv", text: "a,b" }]);
    expect(filesOfChat).toHaveBeenCalledWith("c1", attached, undefined);
  });

  it("says so when there is no conversation to keep a produced file in", async () => {
    const { calls, executeTool } = recorder();
    const writeBlob = vi.fn();
    const r = makeChatToolRunner(
      options({ conversationId: "", ports: { executeTool, writeBlob: writeBlob as never } }),
    );
    await r.runTool("run_python", "{}", "t1");
    await expect(calls[0].ctx.onExecFile?.({ path: "a.bin", bytes: new Uint8Array(1) } as never)).rejects.toThrow("no chat");
    expect(writeBlob).not.toHaveBeenCalled();
  });
});

describe("makeChatToolRunner — sub-agents", () => {
  it("runs each sub-agent through the router and charges the parent budget", async () => {
    const { calls, executeTool } = recorder();
    const posted: Record<string, unknown>[] = [];
    const post = async function* (body: Record<string, unknown>): AsyncIterable<WireEvent> {
      posted.push(body);
      yield { type: "delta", text: "Found it." } as WireEvent;
      yield { type: "usage", promptTokens: 100, completionTokens: 10 } as WireEvent;
      yield { type: "done", finishReason: "stop" } as WireEvent;
    };
    const turn = { ...options().turn };
    const r = makeChatToolRunner(
      options({ turn, post, costOf: () => 0.01, ports: { executeTool } }),
    );
    await r.runTool("spawn_subagents", "{}", "t1");
    const out = await calls[0].ctx.spawnSubagents?.([
      { instruction: "Look into A", label: "A" },
      { instruction: "Look into B", label: "B" },
    ] as never);
    expect(out?.content).toContain("Found it.");
    expect(posted).toHaveLength(2);
    // The read-only toolset never includes the fan-out itself.
    const offered = (posted[0].tools as { function: { name: string } }[] | undefined) ?? [];
    expect(offered.map((t) => t.function.name)).not.toContain("spawn_subagents");
    expect(turn.budget.spentUsd).toBeCloseTo(0.02, 5);
  });
});

describe("makeChatToolRunner — a plan comes first", () => {
  const planned = (decide: () => PlanDecision) => {
    const { calls, executeTool } = recorder();
    const asked = vi.fn(async () => decide());
    const plan = createPlanGate({ ask: asked });
    return { calls, asked, plan, runner: makeChatToolRunner(options({ plan, ports: { executeTool } })) };
  };

  it("looks things up, and changes nothing until the plan is approved", async () => {
    const { calls, plan, runner } = planned(() => ({ approved: true }));
    expect((await runner.runTool("web_search", "{}", "t1")).content).toBe("ran web_search");
    const early = await runner.runTool("atlas_open", '{"page":"/compare"}', "t2");
    expect(early.isError).toBe(true);
    expect(early.content).toContain("has not been approved");
    expect(calls.map((c) => c.name)).toEqual(["web_search"]);

    await calls[0].ctx.proposePlan!("1. Open the page");
    expect(plan.planning).toBe(false);
    expect((await runner.runTool("atlas_open", '{"page":"/compare"}', "t3")).content).toBe("ran atlas_open");
  });

  it("does not count the time the person thinks about it", async () => {
    let now = 0;
    const budget = new BuildBudget(limitsFor(true), () => now);
    const { calls, executeTool } = recorder();
    const plan = createPlanGate({
      ask: async () => {
        now += 600_000;
        return { approved: true };
      },
    });
    const o = options({ plan, ports: { executeTool } });
    const runner = makeChatToolRunner({ ...o, turn: { ...o.turn, budget } });
    await runner.runTool("web_search", "{}", "t1");
    await calls[0].ctx.proposePlan!("1. Wait");
    expect(budget.elapsedMs).toBe(0);
  });
});
