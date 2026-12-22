import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { AskUserCard } from "./ask-user-card";
import { TodoList } from "@/components/chat/turn/todo-list";

describe("AskUserCard", () => {
  it("answers with an option in one click, or skips with nothing", () => {
    const onAnswer = vi.fn();
    render(<AskUserCard question="Which colour?" options={["Blue", "Red"]} onAnswer={onAnswer} />);
    expect(screen.getByRole("dialog", { name: /question/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Red" }));
    expect(onAnswer).toHaveBeenLastCalledWith("Red");
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onAnswer).toHaveBeenLastCalledWith("");
  });

  it("points at the composer when there are no options", () => {
    render(<AskUserCard question="What name?" onAnswer={() => {}} />);
    expect(screen.getByText("Type your answer below")).toBeTruthy();
  });
});

describe("TodoList", () => {
  it("counts what is done and marks the item in progress", () => {
    render(
      <TodoList
        live={false}
        todos={[
          { content: "Read", status: "completed" },
          { content: "Write", status: "in_progress" },
          { content: "Check", status: "pending" },
        ]}
      />,
    );
    expect(screen.getByText("1 of 3 done")).toBeTruthy();
    expect(screen.getByText("(in progress)", { exact: false })).toBeTruthy();
  });
});
