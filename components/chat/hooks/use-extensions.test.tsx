import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingApproval } from "@/lib/mcp/approval";

const updateConnector = vi.fn(async () => undefined);
vi.mock("@/lib/mcp/registry", () => ({
  listEnabledConnectors: async () => [{ id: "cal", approvals: {} }],
  updateConnector: (...a: unknown[]) => updateConnector(...(a as [])),
}));
vi.mock("@/lib/skills/registry", () => ({ listEnabledSkills: async () => [] }));

import { useExtensions } from "./use-extensions";

const call = (toolName: string, args = "{}"): PendingApproval => ({
  toolName,
  connectorId: "cal",
  connectorName: "Calendar",
  tool: toolName,
  description: "",
  args,
});

async function setup() {
  const hook = renderHook(() => useExtensions());
  await act(async () => {});
  const ask = (p: PendingApproval) => {
    const answer: { value?: boolean } = {};
    act(() => void hook.result.current.requestApproval(p).then((v) => (answer.value = v)));
    return answer;
  };
  return { hook, ask };
}

describe("approvals in Chat", () => {
  beforeEach(() => updateConnector.mockClear());

  it("keeps a second request waiting instead of refusing it", async () => {
    const { hook, ask } = await setup();
    const a = ask(call("create", '{"n":1}'));
    const b = ask(call("remove"));
    expect(hook.result.current.pendingApproval?.toolName).toBe("create");

    await act(async () => hook.result.current.decide(true, null));
    expect(a.value).toBe(true);
    expect(b.value).toBeUndefined();
    expect(hook.result.current.pendingApproval?.toolName).toBe("remove");

    await act(async () => hook.result.current.decide(false, null));
    expect(b.value).toBe(false);
    expect(hook.result.current.pendingApproval).toBeNull();
  });

  it("uses a remembered answer for the same tool further back, and only for it", async () => {
    const { hook, ask } = await setup();
    const a = ask(call("create"));
    const other = ask(call("remove"));
    const again = ask(call("create"));
    await act(async () => hook.result.current.decide(true, "always"));
    expect([a.value, again.value, other.value]).toEqual([true, true, undefined]);
    expect(updateConnector).toHaveBeenCalledTimes(1);
    expect(hook.result.current.pendingApproval?.toolName).toBe("remove");
  });

  it("refuses everything that is waiting when the run is stopped", async () => {
    const { hook, ask } = await setup();
    const a = ask(call("create"));
    const b = ask(call("remove"));
    await act(async () => hook.result.current.dropApprovals());
    expect([a.value, b.value]).toEqual([false, false]);
    expect(hook.result.current.pendingApproval).toBeNull();
  });
});
