import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MessagePart } from "@/lib/agent-core/types";
import { TurnSteps } from "./turn-steps";

const parts: MessagePart[] = [
  { type: "thinking", text: "I should look this up.", ms: 3_400 },
  { type: "text", text: "Let me search for that." },
  {
    type: "tool",
    id: "t1",
    name: "web_search",
    arguments: '{"search_query":"tcp congestion"}',
    result: "[1] TCP - Wikipedia\nhttps://en.wikipedia.org/wiki/TCP\nAbout TCP",
    status: "done",
  },
  { type: "text", text: "TCP halves its window [1]." },
];

describe("TurnSteps", () => {
  it("shows every step while the model is still working", () => {
    render(<TurnSteps parts={parts.slice(0, 3)} streaming answering={false} />);
    expect(screen.getByText("Searched the web")).toBeTruthy();
    expect(screen.getByText("tcp congestion")).toBeTruthy();
    expect(screen.getByText("Let me search for that.")).toBeTruthy();
    expect(screen.getByRole("button", { expanded: true })).toBeTruthy();
  });

  it("folds to one summary line once the answer has started, and reopens on click", () => {
    render(<TurnSteps parts={parts} streaming={false} answering />);
    const header = screen.getByRole("button", { name: /Thought for 3s · searched the web/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens a search step to the sources it found", () => {
    render(<TurnSteps parts={parts} streaming={false} answering defaultOpen />);
    fireEvent.click(screen.getByText("Searched the web"));
    const link = screen.getByText("TCP - Wikipedia").closest("a");
    expect(link?.getAttribute("href")).toBe("https://en.wikipedia.org/wiki/TCP");
  });

  it("says the turn is alive before anything is recorded", () => {
    render(<TurnSteps streaming answering={false} />);
    expect(screen.getByRole("status").textContent).toContain("Thinking");
  });

  it("renders nothing for a plain finished reply", () => {
    const { container } = render(<TurnSteps streaming={false} answering />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps a failed step open and marks it", () => {
    render(
      <TurnSteps
        parts={[{ type: "tool", id: "t9", name: "run_python", arguments: "{}", result: "boom", status: "error" }]}
        streaming={false}
        answering
      />,
    );
    expect(screen.getByText("Ran Python (failed)")).toBeTruthy();
    expect(screen.getAllByRole("button", { expanded: true }).length).toBeGreaterThan(0);
  });
});
