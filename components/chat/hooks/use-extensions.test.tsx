import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingApproval } from "@/lib/mcp/approval";
import { useSettingsStore } from "@/lib/store/settings-store";

const updateConnector = vi.fn(async () => undefined);
vi.mock("@/lib/mcp/registry", () => ({
  listEnabledConnectors: async () => [{ id: "cal", approvals: {} }],
  updateConnector: (...a: unknown[]) => updateConnector(...(a as [])),
}));
vi.mock("@/lib/skills/registry", () => ({ listEnabledSkills: async () => [] }));

import { useExtensions } from "./use-extensions";

const call = (toolName: string, over: Partial<PendingApproval> = {}): PendingApproval => ({
  toolName,
  connectorId: "cal",
  connectorName: "Calendar",
  tool: toolName,
  description: "",
  args: "{}",
  ...over,
});

describe("a remembered answer", () => {
  beforeEach(() => updateConnector.mockClear());

  it("is kept on the connector, for that tool alone", async () => {
    const hook = renderHook(() => useExtensions());
    await act(async () => {});
    await act(async () => hook.result.current.remember(call("create"), "always"));
    expect(updateConnector).toHaveBeenCalledTimes(1);
    expect(updateConnector).toHaveBeenCalledWith("cal", { approvals: { create: "always" } });
  });

  it("is kept in the settings for Atlas's own tools", async () => {
    const hook = renderHook(() => useExtensions());
    await act(async () => {});
    act(() => hook.result.current.remember(call("atlas_open", { surface: "atlas", connectorId: "atlas" }), "never"));
    expect(useSettingsStore.getState().toolPolicy).toMatchObject({ atlas_open: "never" });
    expect(updateConnector).not.toHaveBeenCalled();
  });
});
