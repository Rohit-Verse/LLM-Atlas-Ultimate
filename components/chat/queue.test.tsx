import { fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { enqueue, holdQueue, useQueueStore } from "@/lib/chat/queue";
import { Queue } from "./queue";

const texts = () => useQueueStore.getState().lines.c1?.items.map((i) => i.text) ?? [];
beforeEach(() => useQueueStore.setState({ lines: {} }));

describe("messages that wait", () => {
  it("say when they will go", () => {
    enqueue("c1", "and make it blue");
    const show = (offline: boolean) => <Queue chat="c1" offline={offline} onSendNow={vi.fn()} onEdit={vi.fn()} />;
    const { rerender } = render(show(false));
    expect(screen.getByText("Sends when this is done")).toBeTruthy();
    rerender(show(true));
    expect(screen.getByText("Sends when you are back online")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
    holdQueue("c1");
    rerender(show(false));
    expect(screen.getByText("Not sent yet")).toBeTruthy();
  });

  it("can be changed, removed, or sent at once", () => {
    enqueue("c1", "first");
    enqueue("c1", "second");
    const onEdit = vi.fn();
    const onSendNow = vi.fn();
    render(<Queue chat="c1" offline={false} onSendNow={onSendNow} onEdit={onEdit} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Send now" })[1]);
    expect(onSendNow).toHaveBeenCalledWith(useQueueStore.getState().lines.c1.items[1].id);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ text: "first" }));
    expect(texts()).toEqual(["second"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(texts()).toEqual([]);
  });
});
