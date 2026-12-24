import { fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThreadActionsProvider } from "@/components/conversation/actions";
import type { ChatMessage } from "@/lib/chat/types";
import { Reply, ReplyActionsProvider, type ReplyActions } from "./reply";

const act = {
  canAct: true,
  edit: vi.fn(),
  regenerate: vi.fn(),
  secondOpinion: vi.fn(),
  carryOn: vi.fn(),
  pin: vi.fn(),
  fork: vi.fn(),
  version: vi.fn(),
  openMade: vi.fn(),
  openSettings: vi.fn(),
  tts: { supported: true, speakingId: null, speak: vi.fn(), cancel: vi.fn(), toggle: vi.fn() },
} satisfies ReplyActions;

const message = (over: Partial<ChatMessage>): ChatMessage => ({ id: "r1", role: "assistant", content: "", createdAt: 1, ...over });
const show = (over: Partial<ChatMessage>, props: Partial<React.ComponentProps<typeof Reply>> = {}, actions: Partial<ReplyActions> = {}) =>
  render(
    <ThreadActionsProvider value={{}}>
      <ReplyActionsProvider value={{ ...act, ...actions }}>
        <Reply message={message(over)} conversationId="c1" live={false} newest index={0} count={1} {...props} />
      </ReplyActionsProvider>
    </ThreadActionsProvider>,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => vi.clearAllMocks());

describe("a reply", () => {
  it("shows its work above its answer, and what can be done with it", () => {
    show({
      content: "It is 12 degrees.",
      parts: [
        { type: "tool", id: "t1", name: "web_search", arguments: '{"query":"weather"}', status: "done", result: "12" },
        { type: "text", text: "It is 12 degrees." },
      ],
    });
    const work = screen.getByRole("button", { name: /search/i });
    const answer = screen.getByText("It is 12 degrees.");
    expect(work.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    press("Read aloud");
    expect(act.tts.toggle).toHaveBeenCalledWith("r1", "It is 12 degrees.");
    press("Try again");
    expect(act.regenerate).toHaveBeenCalledWith("r1");
  });

  it("opens what it made, and does not print it", () => {
    show({ content: 'Here you go.\n\n```html path="tips.html"\n<!doctype html><title>Tip calculator</title><p>1</p>\n```' });
    expect(screen.queryByText(/doctype/)).toBeNull();
    press(/Tip calculator/);
    expect(act.openMade).toHaveBeenCalledWith("tips.html", "r1");
  });

  it("says why there is no answer, and lets it be tried again", () => {
    show({ error: true, content: "The free model is busy." });
    expect(screen.getByRole("alert").textContent).toContain("The free model is busy.");
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    expect(act.regenerate).toHaveBeenCalledWith("r1");
  });

  it("says that it stopped before the first word", () => {
    show({});
    expect(screen.getByText("This stopped before anything was written.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    expect(act.regenerate).toHaveBeenCalledWith("r1");
  });

  it("says nothing of the kind while it is being written", () => {
    show({}, { live: true });
    expect(screen.queryByText(/stopped/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("carries on where it was cut off", () => {
    show({ content: "The first half", cutShort: "The connection was lost." });
    expect(screen.getByText(/The connection was lost/)).toBeTruthy();
    press("Carry on");
    expect(act.carryOn).toHaveBeenCalledWith("r1");
  });

  it("does not say that something still runs once the page was closed on it", () => {
    const { unmount } = show({ streamState: "streaming", parts: [{ type: "tool", id: "t1", name: "ask_user", arguments: '{"question":"Which colour?"}', status: "running" }] });
    expect(screen.getByRole("button", { name: /Asked you/ })).toBeTruthy();
    expect(screen.queryByText(/Asking you/)).toBeNull();
    unmount();
    show({ streamState: "streaming", parts: [{ type: "tool", id: "t1", name: "web_search", arguments: '{"query":"weather"}', status: "running" }] });
    expect(screen.getByRole("button", { name: /Could not search/ })).toBeTruthy();
    press("Carry on");
    expect(act.carryOn).toHaveBeenCalledWith("r1");
  });

  it("can be carried on after it was stopped by hand", () => {
    show({ content: "The first half", stopReason: "person" });
    expect(screen.getByText("You stopped this reply.")).toBeTruthy();
    press("Carry on");
    expect(act.carryOn).toHaveBeenCalledWith("r1");
  });

  it("offers a higher limit only where a limit stopped it", () => {
    const { unmount } = show({ content: "Half", stoppedBy: "Stopped at $1.00.", stopReason: "cost" });
    press("Carry on");
    expect(act.carryOn).toHaveBeenCalledWith("r1");
    press("Change the limit");
    expect(act.openSettings).toHaveBeenCalled();
    unmount();
    show({ content: "Half", stoppedBy: "It went round in circles.", stopReason: "looping" });
    expect(screen.queryByRole("button", { name: "Carry on" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change the limit" })).toBeNull();
    // Never a line without a way on.
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    expect(act.regenerate).toHaveBeenCalledWith("r1");
  });

  it("steps through its versions, and waits while something runs", () => {
    show({ content: "Second try" }, { index: 1, count: 2 }, { canAct: false });
    expect(screen.getByText("2/2")).toBeTruthy();
    press("Previous version");
    expect(act.version).toHaveBeenCalledWith("r1", -1);
    expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
