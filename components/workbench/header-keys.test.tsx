import { act, fireEvent } from "@testing-library/react";
import * as React from "react";
import { MessagesSquare } from "lucide-react";
import { render, screen } from "@/components/test-render";
import { afterEach, describe, expect, it } from "vitest";
import { useWorkbench } from "@/lib/workbench/store";
import { usePaneKeys } from "./header";

const KEY = "chat:a";
const panes = [{ id: "side" as const, title: "Side chat", icon: MessagesSquare, keys: "Ctrl+;", body: () => null }];

/** A pane whose content is fetched when it is first opened. */
function Page({ loaded }: { loaded: boolean }) {
  usePaneKeys(KEY, panes);
  return (
    <>
      <input aria-label="Elsewhere" />
      <section id={`${KEY}-pane-side`}>{loaded && <textarea aria-label="Side message" />}</section>
    </>
  );
}
const open = () => fireEvent.keyDown(window, { key: ";", code: "Semicolon", ctrlKey: true });
const later = () => act(() => new Promise((r) => setTimeout(r, 80)));

describe("a pane that is opened to be typed in", () => {
  afterEach(() => useWorkbench.setState({ layouts: {}, front: {}, narrow: false }));

  it("gets the keyboard, also when it still had to be fetched", async () => {
    const { rerender } = render(<Page loaded={false} />);
    open();
    await later();
    rerender(<Page loaded />);
    await later();
    expect(document.activeElement).toBe(screen.getByLabelText("Side message"));
  });

  it("does not take it from someone who went on elsewhere", async () => {
    const { rerender } = render(<Page loaded={false} />);
    open();
    screen.getByLabelText("Elsewhere").focus();
    await later();
    rerender(<Page loaded />);
    await later();
    expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
  });
});
