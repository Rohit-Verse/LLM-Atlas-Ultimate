import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog } from "./alert-dialog";
import { Toaster, toast, useToastStore } from "./toast";
import { Textarea } from "./textarea";

describe("ui primitives", () => {
  it("ConfirmDialog focuses Cancel first and confirms only on the confirm button", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Delete this conversation?"
        confirmLabel="Delete"
        destructive
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.click(screen.getByText("Delete"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("toast shows a notice, runs its action, and keeps at most three", () => {
    render(<Toaster />);
    const undo = vi.fn();
    act(() => {
      toast("Conversation deleted", { action: { label: "Undo", onClick: undo } });
    });
    fireEvent.click(screen.getByText("Undo"));
    expect(undo).toHaveBeenCalled();
    act(() => {
      for (let i = 0; i < 5; i++) toast(`n${i}`);
    });
    expect(useToastStore.getState().items.map((t) => t.message)).toEqual(["n2", "n3", "n4"]);
  });

  it("Textarea forwards its ref and value", () => {
    const ref = { current: null as HTMLTextAreaElement | null };
    render(<Textarea ref={ref} autoGrow value="hello" onChange={() => {}} />);
    expect(ref.current?.value).toBe("hello");
  });
});
