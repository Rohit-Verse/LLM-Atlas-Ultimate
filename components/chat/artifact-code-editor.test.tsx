import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { ArtifactCodeEditor } from "./artifact-code-editor";

const SOURCE = "<h1>Hello</h1>\n<p>One</p>\n<p>One</p>\n<footer>Bye</footer>";

function select(box: HTMLTextAreaElement, text: string, nth = 0) {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = box.value.indexOf(text, at + 1);
  box.setSelectionRange(at, at + text.length);
  fireEvent.select(box);
}

describe("ArtifactCodeEditor", () => {
  it("saves a hand edit, and only once something changed", () => {
    const onSave = vi.fn();
    render(<ArtifactCodeEditor code={SOURCE} path="index.html" onSave={onSave} onCancel={() => {}} />);
    const save = screen.getByRole("button", { name: /Save as new version/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const box = screen.getByLabelText("Edit index.html source") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: SOURCE.replace("Hello", "Hi") } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(SOURCE.replace("Hello", "Hi"));
  });

  it("asks about a selection with an exact, unique snippet", () => {
    const onAsk = vi.fn();
    render(
      <ArtifactCodeEditor code={SOURCE} path="index.html" onSave={() => {}} onCancel={() => {}} onAsk={onAsk} />,
    );
    const box = screen.getByLabelText("Edit index.html source") as HTMLTextAreaElement;
    select(box, "<footer>Bye</footer>");
    fireEvent.change(screen.getByLabelText("Change to make to the selection"), {
      target: { value: "make it say Goodbye" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));
    const prompt = onAsk.mock.calls[0][0] as string;
    expect(prompt).toContain("in `index.html`");
    expect(prompt).toContain("<footer>Bye</footer>");
    expect(prompt).toContain("make it say Goodbye");
  });

  it("grows an ambiguous selection until it names one place", () => {
    const onAsk = vi.fn();
    render(
      <ArtifactCodeEditor code={SOURCE} path="index.html" onSave={() => {}} onCancel={() => {}} onAsk={onAsk} />,
    );
    const box = screen.getByLabelText("Edit index.html source") as HTMLTextAreaElement;
    // "<p>One</p>" appears twice; the first one is anchored by the line above it.
    select(box, "<p>One</p>", 0);
    fireEvent.change(screen.getByLabelText("Change to make to the selection"), {
      target: { value: "say Two" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));
    expect(onAsk.mock.calls[0][0]).toContain("<h1>Hello</h1>\n<p>One</p>");
  });
});
