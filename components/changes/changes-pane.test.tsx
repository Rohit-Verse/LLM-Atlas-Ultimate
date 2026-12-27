import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changedBy } from "@/components/chat/panes/changes";
import type { MadeFile } from "@/components/chat/hooks/use-chat-files";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { PointedAt } from "@/lib/workbench/context";
import { ChangesPane, type ChangesPaneProps } from "./changes-pane";

afterEach(cleanup);

const lines = (n: number, change: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join("\n");
const CHANGE = { path: "src/app.js", before: lines(30), after: lines(30, { 5: "five", 20: "twenty" }) };

async function show(props: Partial<ChangesPaneProps> = {}) {
  const pointed: PointedAt[] = [];
  const put = vi.fn(async () => {});
  render(
    <TooltipProvider>
      <ChangesPane scopes={[{ value: "all", label: "All", none: "Nothing here", read: async () => [CHANGE] }]} busy={false} onPoint={(p) => pointed.push(p)} put={put} {...props} />
    </TooltipProvider>,
  );
  await act(async () => {});
  return { pointed, put };
}

describe("the Changes pane", () => {
  it("puts a comment on lines into the message, with the lines", async () => {
    const { pointed } = await show();
    const file = await screen.findByRole("region", { name: "src/app.js" });
    const numbers = within(file).getAllByRole("button", { name: "Comment on line 5" });
    fireEvent.pointerDown(numbers.at(-1)!, { button: 0 });
    fireEvent.pointerEnter(within(file).getByRole("button", { name: "Comment on line 7" }));
    fireEvent.pointerUp(window);
    const box = await screen.findByRole("textbox", { name: "Comment on app.js, lines 5 to 7" });
    fireEvent.change(box, { target: { value: "Say it in capitals" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(pointed).toHaveLength(1);
    expect(pointed[0]).toMatchObject({ label: "app.js, lines 5 to 7", comment: true });
    expect(pointed[0].text).toContain("+ five\n  line 6\n  line 7");
    expect(pointed[0].text).toContain("Their comment: Say it in capitals");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("undoes a part, a file, and all of it after asking", async () => {
    const { put } = await show();
    await screen.findByRole("region", { name: "src/app.js" });
    fireEvent.click(screen.getAllByRole("button", { name: "Undo this part" })[1]);
    await waitFor(() => expect(put).toHaveBeenLastCalledWith([{ path: "src/app.js", to: lines(30, { 5: "five" }) }]));
    await waitFor(() => expect((screen.getByRole("button", { name: "Undo this file" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Undo this file" }));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith([{ path: "src/app.js", to: CHANGE.before }]));
  });

  it("undoes nothing while Atlas works, and says when there is nothing", async () => {
    await show({ busy: true });
    expect(((await screen.findByRole("button", { name: "Undo this file" })) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    await show({ scopes: [{ value: "all", label: "All", none: "Nothing here", read: async () => [] }] });
    expect(await screen.findByText("Nothing here")).toBeTruthy();
  });
});

describe("what a reply in Chat changed", () => {
  const v = (code: string, messageId?: string, elsewhere?: boolean) => ({ type: "html" as const, lang: "html", code, title: "t", path: "a.html", messageId, elsewhere });
  const file = (path: string, ...versions: MadeFile["versions"]): MadeFile => ({ path, versions });

  it("is each file before it and as it is now, whatever was tried elsewhere", () => {
    const files = [file("a.html", v("other try", "x", true), v("one", "m1"), v("two", "m2"), v("two mended")), file("new.css", v("body", "m2")), file("old.js", v("js", "m1"))];
    expect(changedBy(files, "m2")).toEqual([
      { path: "a.html", before: "one", after: "two mended" },
      { path: "new.css", before: null, after: "body" },
    ]);
    expect(changedBy(files, undefined)).toEqual([]);
  });
});
