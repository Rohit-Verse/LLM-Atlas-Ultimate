import { beforeEach, describe, expect, it } from "vitest";
import { dequeue, enqueue, holdQueue, moveQueue, releaseQueue, useQueueStore } from "./queue";

const line = (chat = "c1") => useQueueStore.getState().lines[chat];
beforeEach(() => useQueueStore.setState({ lines: {} }));

describe("queued messages", () => {
  it("leave in the order they were typed, each conversation on its own", () => {
    enqueue("c1", "first");
    enqueue("c1", "second");
    enqueue("c2", "elsewhere");
    expect(dequeue("c1")?.text).toBe("first");
    expect(dequeue("c1")?.text).toBe("second");
    expect(dequeue("c1")).toBeUndefined();
    expect(useQueueStore.getState().lines).toEqual({ c2: expect.objectContaining({ held: false }) });
  });

  it("can be taken back one by one", () => {
    enqueue("c1", "first");
    enqueue("c1", "second");
    const second = line()!.items[1];
    expect(dequeue("c1", second.id)?.text).toBe("second");
    expect(line()!.items.map((i) => i.text)).toEqual(["first"]);
  });

  it("wait after a stop until told to go, or until something new is added", () => {
    enqueue("c1", "first");
    holdQueue("c1");
    expect(line()!.held).toBe(true);
    releaseQueue("c1");
    expect(line()!.held).toBe(false);
    holdQueue("c1");
    enqueue("c1", "second");
    expect(line()!.held).toBe(false);
    // Holding an empty line leaves nothing behind.
    holdQueue("c9");
    expect(line("c9")).toBeUndefined();
  });
});

describe("a line whose chat changes", () => {
  it("goes along when a new chat gets its id", () => {
    enqueue("new", "typed too early");
    moveQueue("new", "c1");
    expect(line("new")).toBeUndefined();
    expect(line("c1")!.items.map((i) => i.text)).toEqual(["typed too early"]);
  });

  it("is gone with the chat", () => {
    enqueue("c1", "never sent");
    moveQueue("c1");
    expect(useQueueStore.getState().lines).toEqual({});
  });
});
