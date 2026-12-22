import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/chat/types";
import { overlayInflight } from "./inflight";
import { createTurnSink } from "./turn-sink";

function fakeStore(activeId: string | null) {
  const node = { id: "a1", role: "assistant", content: "", createdAt: 0 } as ChatMessage;
  const state = {
    activeId,
    tree: { nodes: { a1: { ...node } } as Record<string, ChatMessage> },
    patchMessage: vi.fn((id: string, p: Partial<ChatMessage>) => {
      state.tree.nodes[id] = { ...state.tree.nodes[id], ...p };
    }),
    persistMessage: vi.fn(async () => {}),
    persistNode: vi.fn(async () => {}),
  };
  return { state, store: { getState: () => state } as never };
}

describe("createTurnSink", () => {
  let done: (() => void) | undefined;
  afterEach(() => done?.());

  it("forwards changes to the store while its conversation is on screen", async () => {
    const { state, store } = fakeStore("c1");
    const sink = createTurnSink("c1", "a1", store);
    done = sink.done;
    sink.patch({ content: "Hello" });
    expect(state.patchMessage).toHaveBeenCalledWith("a1", { content: "Hello" });
    await sink.persist();
    expect(state.persistMessage).toHaveBeenCalledWith("a1");
    expect(state.persistNode).not.toHaveBeenCalled();
  });

  it("keeps writing and saves by conversation id after the user switches away", async () => {
    const { state, store } = fakeStore("c1");
    const sink = createTurnSink("c1", "a1", store);
    done = sink.done;
    sink.patch({ content: "Hel" });
    state.activeId = "c2";
    sink.patch({ content: "Hello, world" });
    // Not forwarded: the store now holds another conversation.
    expect(state.patchMessage).toHaveBeenCalledTimes(1);
    expect(sink.current()?.content).toBe("Hello, world");
    await sink.persist();
    expect(state.persistNode).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ id: "a1", content: "Hello, world" }),
    );
  });

  it("lets a reopened conversation show the reply as it is now, not as last saved", () => {
    const { state, store } = fakeStore("c2");
    const sink = createTurnSink("c1", "a1", store);
    done = sink.done;
    sink.patch({ content: "newer than disk", streamState: "streaming" });
    const disk = [
      { id: "u1", role: "user", content: "Hi", createdAt: 0 },
      { id: "a1", role: "assistant", content: "old", createdAt: 0 },
    ] as ChatMessage[];
    expect(overlayInflight("c1", disk).find((m) => m.id === "a1")?.content).toBe("newer than disk");
    // Another conversation's rows are untouched.
    expect(overlayInflight("c2", disk)).toBe(disk);
    sink.done();
    expect(overlayInflight("c1", disk)).toBe(disk);
    void state;
  });
});
