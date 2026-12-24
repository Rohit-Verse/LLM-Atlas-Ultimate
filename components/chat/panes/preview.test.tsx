import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@/components/test-render";
import type { FileVersion, MadeFile } from "@/components/chat/hooks/use-chat-files";
import { PreviewPane, type PreviewPaneProps } from "./preview";

vi.mock("@/components/chat/use-inlined-runtime", () => ({ useInlinedRuntime: (doc: string) => doc }));

const version = (code: string, over: Partial<FileVersion> = {}): FileVersion => ({ type: "html", lang: "html", title: "Tips", path: "index.html", code, ...over });
const file = (path: string, ...versions: FileVersion[]): MadeFile => ({ path, id: path, versions: versions.map((v, i) => ({ number: i + 1, ...v, path })) });
const PAGE = file("index.html", version("<title>Tips</title><p>one</p>"), version("<title>Tips</title><p>two</p>"));
const CSS = file("styles.css", version("body { margin: 0 }", { type: "code", lang: "css" }));

const on = { onLook: vi.fn(), onRestore: vi.fn(), onKeep: vi.fn(), onAsk: vi.fn(), onPoint: vi.fn(), onFix: vi.fn(), onErrors: vi.fn(), onCopy: vi.fn() };
const pane = (over: Partial<PreviewPaneProps> = {}) => <PreviewPane conversationId="c" files={[PAGE]} reads={1} path="index.html" picked={false} version={null} busy={false} {...on} {...over} />;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const frame = () => document.querySelector("iframe");
/** Radix menus open on the pointer going down. */
async function menu(name: string | RegExp) {
  const trigger = screen.getByRole("button", { name });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}

beforeEach(() => vi.clearAllMocks());

describe("the Preview pane", () => {
  it("says what it is for while there is nothing, and that something comes while Atlas works", () => {
    const { rerender } = render(pane({ files: [], path: null }));
    expect(screen.getByText("Nothing to preview yet")).toBeTruthy();
    rerender(pane({ files: [], path: null, busy: true }));
    expect(screen.getByText("On its way")).toBeTruthy();
  });

  it("runs the page, and has its source one press away", async () => {
    render(pane());
    await waitFor(() => expect(frame()?.getAttribute("srcdoc")).toContain("<p>two</p>"));
    press("Code");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    // It goes on running behind it, so nothing in it is lost.
    expect(frame()).toBeTruthy();
    press("Preview");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("shows a page that is being written as its source, and offers nothing to edit yet", () => {
    render(pane({ files: [file("index.html", version("<title>Tips</title>\n<p>on", { complete: false }))], busy: true }));
    expect(frame()).toBeNull();
    expect(document.body.textContent).toContain("<p>on");
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("loads a finished page once, when it has the name it saves things under", async () => {
    const written = { path: "index.html", versions: [version("<title>Tips</title><p>one</p>", { complete: true })] };
    const { rerender } = render(pane({ files: [written], busy: true }));
    expect(frame()).toBeNull();
    rerender(pane({ files: [{ ...written, id: "a1" }], busy: true }));
    await waitFor(() => expect(frame()?.getAttribute("srcdoc")).toContain("<p>one</p>"));
    // Where nothing can be kept there is no such name, and the page runs all the same.
    rerender(pane({ files: [written], conversationId: "d", busy: false }));
    await waitFor(() => expect(frame()?.getAttribute("srcdoc")).toContain("<p>one</p>"));
  });

  it("shows what is being written, and the page once all of it is there", async () => {
    const page = file("index.html", version('<link rel="stylesheet" href="styles.css"><p>one</p>'));
    const css = (code: string, complete: boolean) => ({ path: "styles.css", versions: [version(code, { type: "code", lang: "css", path: "styles.css", complete })] });
    const { rerender } = render(pane({ files: [page], busy: true }));
    // Its stylesheet is still to come.
    expect(frame()).toBeNull();
    expect(document.body.textContent).toContain("<p>one</p>");
    rerender(pane({ files: [page, css("body { col", false)], busy: true }));
    expect(document.body.textContent).toContain("body { col");
    expect(frame()).toBeNull();
    rerender(pane({ files: [page, css("body { color: red }", true)], busy: true }));
    await waitFor(() => expect(frame()?.getAttribute("srcdoc")).toContain("body { color: red }"));
  });

  it("stays on the page, and does not load it again, while one of its files is written anew", async () => {
    const page = file("index.html", version('<link rel="stylesheet" href="styles.css"><p>one</p>'));
    const old = version("body { color: red }", { type: "code", lang: "css", path: "styles.css" });
    const css = (...more: FileVersion[]) => ({ path: "styles.css", id: "s", versions: [old, ...more] });
    const { rerender } = render(pane({ files: [page, css()], busy: true }));
    await waitFor(() => expect(frame()).toBeTruthy());
    const doc = frame()!.getAttribute("srcdoc");
    for (const code of ["body", "body { color", "body { color: blue"]) rerender(pane({ files: [page, css({ ...old, code, complete: false })], busy: true }));
    expect(frame()!.getAttribute("srcdoc")).toBe(doc);
    rerender(pane({ files: [page, css({ ...old, code: "body { color: blue }", number: 2 })], busy: true }));
    await waitFor(() => expect(frame()!.getAttribute("srcdoc")).toContain("color: blue"));
  });

  it("stays on what the person chose while something else is written", () => {
    const page = file("index.html", version('<link rel="stylesheet" href="styles.css"><p>one</p>'));
    const css = { path: "styles.css", versions: [version("body {", { type: "code", lang: "css", path: "styles.css", complete: false })] };
    render(pane({ files: [page, css], busy: true, picked: true }));
    expect(document.body.textContent).toContain("<p>one</p>");
  });

  it("calls the only file by its title, and saves it under that", async () => {
    const { rerender } = render(pane());
    expect(screen.getByText("Tips").getAttribute("title")).toBe("index.html");
    expect((await menu("More")).getByRole("menuitem", { name: "Download tips.html" })).toBeTruthy();
    rerender(pane({ files: [PAGE, CSS] }));
    expect(screen.queryByText("Tips")).toBeNull();
  });

  it("goes from one file or version to another", async () => {
    render(pane({ files: [PAGE, CSS] }));
    fireEvent.click((await menu("File: index.html")).getByRole("menuitemradio", { name: "styles.css" }));
    expect(on.onLook).toHaveBeenCalledWith("styles.css");
    fireEvent.click((await menu(/Version 2 of 2/)).getByRole("menuitemradio", { name: /Version 1/ }));
    expect(on.onLook).toHaveBeenCalledWith("index.html", 1);
  });

  it("says that an older version is on screen, and how to get back", async () => {
    render(pane({ version: 1 }));
    await waitFor(() => expect(frame()?.getAttribute("srcdoc")).toContain("<p>one</p>"));
    expect(screen.getByRole("status").textContent).toContain("You are looking at version 1.");
    press("Restore it");
    expect(on.onRestore).toHaveBeenCalledWith("index.html", 1);
    press("Show the newest");
    expect(on.onLook).toHaveBeenCalledWith("index.html");
  });

  it("tells what is missing and offers to make it, but not while Atlas is still at it", async () => {
    const page = file("index.html", version('<link rel="stylesheet" href="styles.css"><p>one</p>'));
    const { rerender } = render(pane({ files: [page], busy: true }));
    expect(screen.queryByRole("button", { name: "Make it" })).toBeNull();
    rerender(pane({ files: [page] }));
    fireEvent.click(await screen.findByRole("button", { name: "Make it" }));
    expect(frame()).toBeTruthy();
    expect(on.onFix).toHaveBeenCalledWith([expect.stringContaining("styles.css")], "Tips", false);
  });

  it("keeps what was typed when another file is looked at", async () => {
    const { rerender } = render(pane({ files: [PAGE, CSS] }));
    press("Code");
    press("Edit");
    fireEvent.change(screen.getByLabelText("Source of index.html"), { target: { value: "mine" } });
    rerender(pane({ files: [PAGE, CSS], path: "styles.css" }));
    expect(screen.queryByLabelText("Source of index.html")).toBeNull();
    rerender(pane({ files: [PAGE, CSS] }));
    expect((screen.getByLabelText("Source of index.html") as HTMLTextAreaElement).value).toBe("mine");
    press("Save");
    expect(on.onKeep).toHaveBeenCalledWith("index.html", "mine");
  });

  it("shows what changed since the version before", () => {
    render(pane());
    press("Code");
    press("What changed");
    expect(document.body.textContent).toContain("one");
    expect(document.body.textContent).toContain("two");
  });

  it("has the rest in one menu", async () => {
    render(pane({ files: [PAGE, CSS] }));
    const more = await menu("More");
    expect(more.getAllByRole("menuitem").map((i) => i.textContent?.trim())).toEqual([
      "Open in a new tab",
      "Console",
      "Fill the screen",
      "Print or save as PDF",
      "Copy the source",
      "Download index.html",
      "Download all 2 files",
      "Continue in a new chat",
    ]);
    await act(async () => void fireEvent.click(more.getByRole("menuitem", { name: "Continue in a new chat" })));
    expect(on.onCopy).toHaveBeenCalled();
  });
});
