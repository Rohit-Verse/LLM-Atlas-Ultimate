import * as React from "react";
import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useTypedEarly } from "./use-typed-early";

const Box = ({ kept = "" }: { kept?: string }) => {
  const [v, set] = React.useState("");
  useTypedEarly(() => document.querySelector("textarea"), v, set);
  React.useEffect(() => set(kept), [kept]);
  return <textarea value={v} onChange={(e) => set(e.target.value)} />;
};

async function open(typed: string, kept?: string) {
  document.body.innerHTML = `<div>${renderToString(<Box kept={kept} />)}</div>`;
  document.querySelector("textarea")!.value = typed;
  const wrong = vi.fn();
  await act(async () => void hydrateRoot(document.body.firstElementChild!, <Box kept={kept} />, { onRecoverableError: wrong }));
  await act(() => new Promise((r) => setTimeout(r, 5)));
  expect(wrong).not.toHaveBeenCalled();
  return document.querySelector("textarea")!.value;
}

describe("a message typed before the page was awake", () => {
  it("is still there afterwards", async () => expect(await open("Hello hills")).toBe("Hello hills"));
  it("goes after what was kept", async () => expect(await open("and more", "A start")).toBe("A start and more"));
  it("leaves an empty box empty", async () => expect(await open("")).toBe(""));
});
