import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useInlinedRuntime } from "./use-inlined-runtime";

const LOCAL = "http://localhost:3000";
const doc = (n: string) =>
  `<html><head><script src="${LOCAL}/artifact-runtime/${n}"></script></head><body>x</body></html>`;

afterEach(() => vi.unstubAllGlobals());

describe("useInlinedRuntime", () => {
  it("holds the frame back on a private origin, then hands over the inlined document", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("window.A=1")));
    const { result } = renderHook(() => useInlinedRuntime(doc("a1.js"), LOCAL));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toContain('data-atlas-runtime="a1.js"'));
    expect(result.current).not.toContain("artifact-runtime/a1.js\"");
  });

  it("falls back to the linked document when the runtime cannot be read, and retries next time", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const first = renderHook(() => useInlinedRuntime(doc("b1.js"), LOCAL));
    await waitFor(() => expect(first.result.current).toBe(doc("b1.js")));
    fetchMock.mockImplementation(async () => new Response("window.B=1"));
    const second = renderHook(() => useInlinedRuntime(doc("b1.js") + " ", LOCAL));
    await waitFor(() => expect(second.result.current).toContain('data-atlas-runtime="b1.js"'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves a public origin's document alone", () => {
    const pub = doc("c1.js").replaceAll(LOCAL, "https://atlas.example");
    const { result } = renderHook(() => useInlinedRuntime(pub, "https://atlas.example"));
    expect(result.current).toBe(pub);
  });
});
