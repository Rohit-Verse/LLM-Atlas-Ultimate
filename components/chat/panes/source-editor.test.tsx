import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/components/test-render";
import { SourceEditor } from "./source-editor";

const SOURCE = "<h1>Hello</h1>\n<p>One</p>\n<p>One</p>\n<footer>Bye</footer>";
const on = { onSave: vi.fn(), onClose: vi.fn(), onAsk: vi.fn() };

/** What is typed belongs to whoever opened it. */
function Editor({ changed = false }: { changed?: boolean }) {
  const [text, setText] = React.useState(SOURCE);
  return <SourceEditor path="index.html" text={text} onText={setText} before={SOURCE} changed={changed} {...on} />;
}
const show = (props: { changed?: boolean } = {}) => {
  vi.clearAllMocks();
  render(<Editor {...props} />);
  return screen.getByLabelText("Source of index.html") as HTMLTextAreaElement;
};
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

function select(box: HTMLTextAreaElement, text: string) {
  const at = box.value.indexOf(text);
  box.setSelectionRange(at, at + text.length);
  fireEvent.select(box);
}
function ask(wish: string) {
  fireEvent.change(screen.getByLabelText("What to change in the selected part"), { target: { value: wish } });
  fireEvent.click(button("Ask Atlas"));
  return on.onAsk.mock.calls[0][0] as string;
}

describe("the source of a file", () => {
  it("can be saved once something in it changed", () => {
    const box = show();
    expect(button("Save").disabled).toBe(true);
    expect(button("Close")).toBeTruthy();
    fireEvent.change(box, { target: { value: SOURCE.replace("Hello", "Hi") } });
    expect(button("Discard")).toBeTruthy();
    fireEvent.click(button("Save"));
    expect(on.onSave).toHaveBeenCalledOnce();
  });

  it("is saved with Ctrl+S, and left with Escape only while nothing would be lost", () => {
    const box = show();
    fireEvent.keyDown(box, { key: "s", ctrlKey: true });
    expect(on.onSave).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "x" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(on.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "s", ctrlKey: true });
    expect(on.onSave).toHaveBeenCalledOnce();
  });

  it("can have a part of it changed by Atlas", () => {
    select(show(), "<footer>Bye</footer>");
    const asked = ask("make it say Goodbye");
    expect(asked).toContain("Change index.html.");
    expect(asked).toContain("<footer>Bye</footer>");
    expect(asked).toContain("make it say Goodbye");
  });

  it("names a part that is there twice by what stands around it", () => {
    select(show(), "<p>One</p>");
    expect(ask("say Two")).toContain("<h1>Hello</h1>\n<p>One</p>");
  });

  it("offers no change of a part while something is unsaved: Atlas would not know it", () => {
    const box = show();
    fireEvent.change(box, { target: { value: `${SOURCE}!` } });
    select(box, "Hello");
    expect(screen.queryByLabelText("What to change in the selected part")).toBeNull();
  });

  it("says when Atlas wrote the file meanwhile", () => {
    show({ changed: true });
    expect(screen.getByText(/Atlas changed this file meanwhile/)).toBeTruthy();
  });
});
