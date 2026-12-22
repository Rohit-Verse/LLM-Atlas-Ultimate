import { describe, expect, it, vi } from "vitest";
import { makeChatVoiceRunner } from "./voice-runner";
import type { ChatMessage } from "@/lib/chat/types";

const m = (id: string, role: "user" | "assistant", content: string, extra: Partial<ChatMessage> = {}) =>
  ({ id, role, content, createdAt: 0, ...extra }) as ChatMessage;

/** A tiny store: a list of messages and its listeners. */
function fakeStore(initial: ChatMessage[]) {
  let messages = initial;
  const listeners = new Set<(last: ChatMessage | undefined) => void>();
  return {
    set(next: ChatMessage[]) {
      messages = next;
      for (const l of listeners) l(messages.at(-1));
    },
    subscribe: (l: (last: ChatMessage | undefined) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    lastMessage: () => messages.at(-1),
    listeners,
  };
}

const cbs = () => ({ onDelta: vi.fn(), onApproval: vi.fn(async () => true), onError: vi.fn() });

describe("makeChatVoiceRunner", () => {
  it("sends the question as a chat turn and streams the new reply", async () => {
    const store = fakeStore([m("a0", "assistant", "earlier answer")]);
    const send = vi.fn(async (text: string) => {
      store.set([m("a0", "assistant", "earlier answer"), m("u1", "user", text)]);
      store.set([...[m("a0", "assistant", "earlier answer"), m("u1", "user", text)], m("a1", "assistant", "Hel")]);
      store.set([...[m("a0", "assistant", "earlier answer"), m("u1", "user", text)], m("a1", "assistant", "Hello.")]);
    });
    const cb = cbs();
    await makeChatVoiceRunner({ send, stop: vi.fn(), ...store })(
      { question: "hi", history: [], signal: new AbortController().signal },
      cb,
    );
    expect(send).toHaveBeenCalledWith("hi");
    expect(cb.onDelta.mock.calls.map((c) => c[0])).toEqual(["Hel", "Hello."]);
    expect(cb.onError).not.toHaveBeenCalled();
    expect(store.listeners.size).toBe(0);
  });

  it("stops the chat turn when the voice session is interrupted", async () => {
    const store = fakeStore([]);
    const ctrl = new AbortController();
    const stop = vi.fn();
    const send = vi.fn(async () => {
      ctrl.abort();
    });
    await makeChatVoiceRunner({ send, stop, ...store })(
      { question: "hi", history: [], signal: ctrl.signal },
      cbs(),
    );
    expect(stop).toHaveBeenCalled();
  });

  it("reports a reply that ended in an error instead of reading it out", async () => {
    const store = fakeStore([]);
    const send = vi.fn(async () => {
      store.set([m("u1", "user", "hi"), m("a1", "assistant", "Rate limited", { error: true })]);
    });
    const cb = cbs();
    await makeChatVoiceRunner({ send, stop: vi.fn(), ...store })(
      { question: "hi", history: [], signal: new AbortController().signal },
      cb,
    );
    expect(cb.onDelta).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith("Rate limited");
  });
});
