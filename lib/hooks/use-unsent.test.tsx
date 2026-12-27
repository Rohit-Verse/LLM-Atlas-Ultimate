import "fake-indexeddb/auto";
import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render, type RenderResult } from "@/components/test-render";
import { forgetUnsent, reloadUnsent, updateUnsent, useUnsentList } from "./use-unsent";

let now: string[] = [];
let set: (next: string[] | ((l: string[]) => string[])) => void;
function Box({ box }: { box: string }) {
  [now, set] = useUnsentList<string>(box);
  return <p>{now.join(",")}</p>;
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));

describe("what waits in a message box", () => {
  let view: RenderResult | undefined;
  const show = async (box: string) => {
    view = render(<Box box={box} />);
    await settle();
  };
  const reload = async () => {
    view?.unmount();
    await reloadUnsent();
  };
  beforeEach(() => sessionStorage.clear());
  afterEach(() => view?.unmount());

  it("is there again after a reload, for the conversation it was in", async () => {
    await show("chat:a");
    act(() => set(["one.pdf"]));
    act(() => set((l) => [...l, "two.pdf"]));
    await reload();
    await show("chat:a");
    expect(now).toEqual(["one.pdf", "two.pdf"]);
    await reload();
    await show("chat:b");
    expect(now).toEqual([]);
  });

  it("is gone once it was sent", async () => {
    await show("chat:c");
    act(() => set(["x"]));
    act(() => set([]));
    await reload();
    await show("chat:c");
    expect(now).toEqual([]);
  });

  it("stays in its own tab, and leaves nothing of a temporary chat", async () => {
    await show("chat:d");
    act(() => set(["mine"]));
    await reload();
    sessionStorage.clear();
    await show("chat:d");
    expect(now).toEqual([]);
    act(() => updateUnsent<string>("chat:d", () => ["secret"], false));
    expect(now).toEqual(["secret"]);
    await reload();
    await show("chat:d");
    expect(now).toEqual([]);
  });

  it("goes with its conversation", async () => {
    await show("chat:e");
    act(() => set(["x"]));
    await forgetUnsent("chat:e");
    await reload();
    await show("chat:e");
    expect(now).toEqual([]);
  });
});
