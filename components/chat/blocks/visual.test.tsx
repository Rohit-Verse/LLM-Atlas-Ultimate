import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnswerVisual from "@/components/chat/blocks/visual";
import { ThreadActionsProvider } from "@/components/conversation/actions";
import { VISUAL_CHANNEL } from "@/lib/chat/visual-doc";

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));

const code = "<h2>Attention</h2><p>Hello</p>";
const frame = () => screen.getByTitle<HTMLIFrameElement>("Attention");
/** What the page in the frame would send. */
const said = (m: object, from: HTMLIFrameElement = frame()) =>
  act(() => void window.dispatchEvent(new MessageEvent("message", { data: { channel: VISUAL_CHANNEL, ...m }, source: from.contentWindow })));

const fill = vi.fn();
const keep = vi.fn();
const show = () =>
  render(
    <ThreadActionsProvider value={{ fill, keep }}>
      <AnswerVisual code={code} fallback={<pre>{code}</pre>} />
    </ThreadActionsProvider>,
  );

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a drawing in an answer", () => {
  it("is as tall as it says, and keeps its place until then", () => {
    show();
    expect(frame().style.height).toBe("180px");
    said({ height: 0 });
    expect(frame().style.height).toBe("180px");
    said({ height: 447 });
    expect(frame().style.height).toBe("447px");
  });

  it("is put up anew when nothing comes out of it, and not for ever", () => {
    show();
    const seen = new Set<HTMLIFrameElement>();
    for (let i = 0; i < 8; i++) {
      seen.add(frame());
      fireEvent.load(frame());
      act(() => void vi.advanceTimersByTime(1_000));
    }
    expect(seen.size).toBe(4);
  });

  it("stays when it has said how tall it is", () => {
    show();
    const first = frame();
    said({ height: 300 });
    fireEvent.load(first);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(frame()).toBe(first);
  });

  it("listens to nobody else", () => {
    show();
    act(() => void window.dispatchEvent(new MessageEvent("message", { data: { channel: VISUAL_CHANNEL, ask: "send this" }, source: window })));
    expect(fill).not.toHaveBeenCalled();
  });

  it("puts its question in the message box", () => {
    show();
    said({ ask: "What about two heads?" });
    expect(fill).toHaveBeenCalledWith("What about two heads?");
  });

  it("says when something in it fails, and offers to ask for a fix", () => {
    show();
    said({ broke: "x is not defined" });
    screen.getByText("Something in it does not work: x is not defined");
    fireEvent.click(screen.getByRole("button", { name: "Ask for a fix" }));
    expect(fill.mock.calls[0][0]).toContain("x is not defined");
  });

  it("shows its code and can be kept", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Keep as a file" }));
    expect(keep).toHaveBeenCalledWith(code, "Attention");
    fireEvent.click(screen.getByRole("button", { name: "Show the code" }));
    screen.getByText(code);
    fireEvent.click(screen.getByRole("button", { name: "Show the drawing" }));
    expect(frame()).toBeTruthy();
  });
});
