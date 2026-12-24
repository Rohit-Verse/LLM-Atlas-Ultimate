import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { askSurface, surfaceApi, useSurfaceApi } from "./surfaces";

const api = () => ({ startNew: vi.fn(), open: vi.fn(), projects: vi.fn() });

describe("reaching Chat and Code from anywhere", () => {
  it("does it at once where the surface is on screen", () => {
    const chat = api();
    const { unmount } = renderHook(() => useSurfaceApi("chat", chat));
    expect(askSurface("chat", { do: "new", text: "Hello" })).toBe(true);
    expect(chat.startNew).toHaveBeenCalledWith("Hello", undefined);
    unmount();
    expect(surfaceApi("chat")).toBeUndefined();
  });

  it("brings along what a page gives it", () => {
    const chat = api();
    const carry = { draft: "Shorter, please" };
    expect(askSurface("chat", { do: "new", carry })).toBe(false);
    renderHook(() => useSurfaceApi("chat", chat)).unmount();
    expect(chat.startNew).toHaveBeenCalledWith(undefined, carry);
  });

  it("keeps what was asked until the surface is there, and does it once", () => {
    expect(askSurface("code", { do: "projects" })).toBe(false);
    const code = api();
    renderHook(() => useSurfaceApi("code", code)).unmount();
    renderHook(() => useSurfaceApi("code", code));
    expect(code.projects).toHaveBeenCalledTimes(1);
    expect(code.startNew).not.toHaveBeenCalled();
  });
});
