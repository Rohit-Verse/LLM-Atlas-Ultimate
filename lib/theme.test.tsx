import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT } from "./theme-script";

let light = false;
let turned: Set<() => void>;
const classes = () => document.documentElement.className;

/** A browser that has `kept` in it, just opened. */
async function open(kept?: string) {
  vi.resetModules();
  localStorage.clear();
  if (kept) localStorage.setItem("theme", kept);
  document.documentElement.className = "font";
  new Function(THEME_SCRIPT)();
  return import("./theme");
}

beforeEach(() => {
  light = false;
  turned = new Set();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return light;
    },
    addEventListener: (_: string, f: () => void) => turned.add(f),
    removeEventListener: (_: string, f: () => void) => turned.delete(f),
  }));
});

describe("the theme", () => {
  it.each([
    [undefined, false, "dark"],
    [undefined, true, "dark"],
    ["light", false, "light"],
    ["system", true, "light"],
    ["system", false, "dark"],
    ["nonsense", true, "dark"],
  ])("with %s kept and a light computer: %s, is %s before and after React", async (kept, computer, theme) => {
    light = computer;
    const { useTheme } = await open(kept);
    expect(classes()).toBe(`font ${theme}`);
    expect(renderHook(() => useTheme()).result.current).toBe(theme);
  });

  it("changes at once, and is kept", async () => {
    const { setTheme, useTheme } = await open();
    const { result } = renderHook(() => useTheme());
    act(() => setTheme("light"));
    expect(result.current).toBe("light");
    expect(classes()).toBe("font light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("goes with the computer only when that was chosen", async () => {
    const { setTheme, useTheme, useThemeChoice } = await open();
    const { result } = renderHook(() => [useThemeChoice(), useTheme()]);
    const turn = (to: boolean) =>
      act(() => {
        light = to;
        turned.forEach((f) => f());
      });
    turn(true);
    expect(result.current).toEqual(["dark", "dark"]);
    act(() => setTheme("system"));
    expect(result.current).toEqual(["system", "light"]);
    turn(false);
    expect(result.current).toEqual(["system", "dark"]);
    expect(classes()).toBe("font dark");
  });

  it("follows a change in another tab", async () => {
    const { useTheme } = await open();
    const { result } = renderHook(() => useTheme());
    act(() => {
      localStorage.setItem("theme", "light");
      window.dispatchEvent(new StorageEvent("storage", { key: "theme", newValue: "light" }));
    });
    expect(result.current).toBe("light");
    expect(classes()).toBe("font light");
  });
});
