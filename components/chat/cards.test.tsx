import { fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ask, useAsksStore } from "@/lib/chat/session/asks";
import type { PendingApproval } from "@/lib/mcp/approval";
import { answerInWords, AskCard } from "./cards";

const open = () => useAsksStore.getState().waiting.c1?.[0];
const send: PendingApproval = { toolName: "mcp__mail__send", connectorId: "mail", connectorName: "Mail", tool: "send", description: "Send a mail", args: '{"to":"sam"}' };

beforeEach(() => useAsksStore.setState({ waiting: {} }));

describe("what a chat waits for", () => {
  it("is nothing most of the time", () => {
    const { container } = render(<AskCard chat="c1" remember={vi.fn()} />);
    expect(container.childElementCount).toBe(0);
  });

  it("takes the answer to a question", async () => {
    const answer = ask("c1", { kind: "question", question: "Which colour?", options: ["Red", "Blue"] });
    render(<AskCard chat="c1" remember={vi.fn()} />);
    expect(screen.getByText("Which colour?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Blue/ }));
    expect(await answer).toBe("Blue");
    expect(open()).toBeUndefined();
  });

  it("starts a plan, or goes on planning", async () => {
    const first = ask("c1", { kind: "plan", plan: "1. Do it" });
    const { rerender } = render(<AskCard chat="c1" remember={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Start/ }));
    expect(await first).toEqual({ approved: true, plan: "1. Do it" });
    const second = ask("c1", { kind: "plan", plan: "1. Do less" });
    rerender(<AskCard chat="c1" remember={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Keep planning/ }));
    expect(await second).toEqual({ approved: false });
  });

  it("asks before something real happens, and shows one at a time", async () => {
    const a = ask("c1", { kind: "approval", pending: send });
    void ask("c1", { kind: "approval", pending: { ...send, args: '{"to":"kim"}' } });
    render(<AskCard chat="c1" remember={vi.fn()} />);
    expect(screen.getAllByRole("button", { name: /^Allow/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Allow/ }));
    expect(await a).toBe(true);
    expect(open()).toBeTruthy();
  });

  it("belongs to its own chat", () => {
    void ask("c2", { kind: "question", question: "Elsewhere?" });
    const { container } = render(<AskCard chat="c1" remember={vi.fn()} />);
    expect(container.childElementCount).toBe(0);
  });
});

describe("words typed while a card is open", () => {
  it("answer the question, change the plan, or say what to do instead", async () => {
    const question = ask("c1", { kind: "question", question: "Which?" });
    answerInWords("c1", open()!, "the second");
    expect(await question).toBe("the second");
    const plan = ask("c1", { kind: "plan", plan: "1." });
    answerInWords("c1", open()!, "leave out step 1");
    expect(await plan).toEqual({ approved: false, feedback: "leave out step 1" });
    const approval = ask("c1", { kind: "approval", pending: send });
    answerInWords("c1", open()!, "make it a draft");
    expect(await approval).toEqual({ instead: "make it a draft" });
  });
});
