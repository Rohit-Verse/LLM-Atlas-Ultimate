import { act, renderHook } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ text: "access=free" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(at.text) }));
import { useAddress, useFirstAddress } from "./use-address";

describe("the address on a page that is built ahead", () => {
  it("is there at once when coming from another page", () => {
    expect(renderHook(() => useAddress()).result.current.get("access")).toBe("free");
  });

  it("is empty while the built page is taken over, and then the real one", async () => {
    const seen: string[] = [];
    const Page = () => {
      const a = useAddress().toString();
      seen.push(a);
      return <p>{a || "nothing"}</p>;
    };
    const box = document.createElement("div");
    // As it was built: for no address.
    box.innerHTML = renderToString(<p>nothing</p>);
    const wrong = vi.fn();
    await act(async () => void hydrateRoot(box, <Page />, { onRecoverableError: wrong }));
    expect(seen[0]).toBe("");
    expect(box.textContent).toBe("access=free");
    expect(wrong).not.toHaveBeenCalled();
  });

  it("stays as it was on arrival for a page that writes its own", () => {
    const { result, rerender } = renderHook(() => useFirstAddress());
    at.text = "access=key";
    rerender();
    expect(result.current.get("access")).toBe("free");
  });
});
