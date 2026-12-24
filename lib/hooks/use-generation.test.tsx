import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useGeneration } from "./use-generation";

it("counts up with every other value, and not with the same one", () => {
  const h = renderHook(({ v }) => useGeneration(v), { initialProps: { v: "a" as string | null } });
  expect(h.result.current).toBe(0);
  h.rerender({ v: "a" });
  expect(h.result.current).toBe(0);
  h.rerender({ v: null });
  h.rerender({ v: "b" });
  expect(h.result.current).toBe(2);
  h.rerender({ v: "a" });
  expect(h.result.current).toBe(3);
});
