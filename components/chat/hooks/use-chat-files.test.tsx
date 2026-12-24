import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MessagePart } from "@/lib/agent-core/types";
import { resetArtifactDb } from "@/lib/chat/artifact-repo";
import { resetIncognito } from "@/lib/chat/incognito";
import { EMPTY_RUN_METERS, useChatRunStore } from "@/lib/chat/session/run-store";
import { treeFromList } from "@/lib/chat/tree";
import type { ChatMessage } from "@/lib/chat/types";
import { resetWorkspaceRepo, workspaceRepo } from "@/lib/chat/workspace/repo";
import { resetWorkspaceDb } from "@/lib/chat/workspace/repo-idb";
import { keepFile } from "@/lib/chat/workspace/sync";
import { useChatStore } from "@/lib/store/chat-store";
import { newestOf, onScreen, useChatFiles, useGrowing, versionFrom, type MadeFile } from "./use-chat-files";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetArtifactDb();
  resetWorkspaceDb();
  resetWorkspaceRepo();
  resetIncognito();
  useChatStore.setState({ activeId: null, messages: [], tree: treeFromList([]), reading: null });
});

const reply = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: "assistant", content, createdAt: 0, ...over });
const page = (path: string, body: string) => `\`\`\`html path="${path}"\n${body}\n\`\`\``;
const writing = (path: string, body: string): MessagePart => ({ type: "tool", id: "t", name: "workspace", arguments: `{"command":"create","path":"${path}","file_text":"${body}`, status: "writing" }) as MessagePart;
const show = (activeId: string, ...messages: ChatMessage[]) => useChatStore.setState({ activeId, messages, tree: treeFromList(messages) });

describe("which file is on screen", () => {
  const all = ["about.html", "index.html", "styles.css"];
  it("is the page a reply made, and of several the one the others belong to", () => {
    expect(onScreen(all, ["styles.css", "about.html", "index.html"], undefined, false)).toBe("index.html");
    expect(onScreen(all, ["about.html"], undefined, false)).toBe("about.html");
  });

  it("stays when a reply only changed a part of it", () => {
    expect(onScreen(all, ["styles.css"], "about.html", false)).toBe("about.html");
    expect(onScreen(all, ["styles.css"], undefined, false)).toBe("index.html");
  });

  it("is what the person picked, until something new is made", () => {
    expect(onScreen(all, ["index.html"], "styles.css", true)).toBe("styles.css");
    expect(onScreen(all, ["index.html"], "about.html", false)).toBe("index.html");
    expect(onScreen(all, ["index.html"], "gone.html", true)).toBe("index.html");
  });

  it("is anything there is before nothing", () => {
    expect(onScreen(["data.csv", "run.py"], ["run.py"], undefined, false)).toBe("run.py");
    expect(onScreen([], [], undefined, false)).toBeNull();
  });
});

describe("a file as one reply left it", () => {
  const file = { path: "a", versions: [["r1"], [], ["r2"]].map(([messageId], i) => ({ type: "html", lang: "html", code: `${i}`, title: "a", number: i + 1, messageId })) } as MadeFile;
  it("is what it wrote and what was mended before the next one", () => {
    expect(versionFrom(file, "r1")?.number).toBe(2);
    expect(versionFrom(file, "r2")?.number).toBe(3);
    expect(versionFrom(file, "r3")).toBeUndefined();
  });
});

describe("the files of a chat", () => {
  it("are read with all they were, and what a tool has changed since", async () => {
    await keepFile("c", { path: "index.html", code: "one", messageId: "r1" });
    await (await workspaceRepo()).writeFile("c", "/workspace/index.html", "one and a half");
    show("c", reply("r1", page("index.html", "one")));
    const { result } = renderHook(() => useChatFiles("c"));
    await waitFor(() => expect(result.current.files).toHaveLength(1));
    expect(result.current.files[0].versions.map((v) => [v.number, v.code])).toEqual([[1, "one"], [undefined, "one and a half"]]);
    expect(result.current).toMatchObject({ open: "index.html", version: null, any: true, maker: "r1" });
  });

  it("are found in the messages of a chat that came without them", async () => {
    show("c", reply("r1", page("index.html", "<title>Tips</title>")));
    const { result } = renderHook(() => useChatFiles("c"));
    await waitFor(() => expect(result.current.files.map((f) => newestOf(f).title)).toEqual(["Tips"]));
  });

  it("can be looked at as they were, gone back to and changed by hand", async () => {
    await keepFile("c", { path: "index.html", code: "one", messageId: "r1" });
    await keepFile("c", { path: "index.html", code: "two", messageId: "r2" });
    show("c", reply("r1", page("index.html", "one")), reply("r2", page("index.html", "two")));
    const { result } = renderHook(() => useChatFiles("c"));
    await waitFor(() => expect(result.current.files).toHaveLength(1));

    act(() => result.current.lookAt("index.html", "r1"));
    expect(result.current.version).toBe(1);
    act(() => result.current.lookAt("index.html", "r2"));
    expect(result.current.version).toBeNull();

    const codes = () => result.current.files[0].versions.map((v) => v.code);
    await act(() => result.current.restore("index.html", 1));
    await waitFor(() => expect(codes()).toEqual(["one", "two", "one"]));
    await act(() => result.current.keep("index.html", "by hand"));
    await waitFor(() => expect(codes()).toEqual(["one", "two", "one", "by hand"]));
    expect(result.current.version).toBeNull();
  });

  it("of another chat are not these", async () => {
    await keepFile("c", { path: "index.html", code: "one" });
    show("c");
    const { result, rerender } = renderHook(({ id }) => useChatFiles(id), { initialProps: { id: "c" } });
    await waitFor(() => expect(result.current.files).toHaveLength(1));
    show("d");
    rerender({ id: "d" });
    expect(result.current).toMatchObject({ files: [], any: false, open: null });
  });

  it("draw nothing again for an answer that makes none, nor while a page grows", async () => {
    const drawn = vi.fn();
    show("c", reply("r1", "Hel"));
    renderHook(() => drawn(useChatFiles("c")));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const before = drawn.mock.calls.length;
    act(() => show("c", reply("r1", "Hello there, this is an answer.")));
    expect(drawn.mock.calls.length).toBe(before);

    act(() => show("c", reply("r1", "", { parts: [writing("index.html", "<p>")] })));
    const started = drawn.mock.calls.length;
    expect(drawn.mock.lastCall?.[0]).toMatchObject({ any: true, open: "index.html" });
    act(() => show("c", reply("r1", "", { parts: [writing("index.html", "<p>one two three")] })));
    expect(drawn.mock.calls.length).toBe(started);
  });
});

describe("a page that is being written", () => {
  it("shows as it grows, and stays until it has been read back", async () => {
    const ctrl = new AbortController();
    const files: MadeFile[] = [{ path: "index.html", versions: [{ type: "html", lang: "html", code: "old", title: "t", path: "index.html", number: 1 }] }];
    act(() => {
      useChatRunStore.getState().begin("c", "r1", ctrl, EMPTY_RUN_METERS);
      show("c", reply("r1", "", { parts: [writing("index.html", "<p>new")] }));
    });
    const { result, rerender } = renderHook(({ f, reads }) => useGrowing("c", f, reads), { initialProps: { f: files, reads: 1 } });
    await waitFor(() => expect(newestOf(result.current[0])).toMatchObject({ code: "<p>new", complete: false }));

    // Written, and not read back yet: the page from before must not flash up.
    act(() => {
      show("c", reply("r1", "Done."));
      useChatRunStore.getState().end("c", ctrl);
    });
    await waitFor(() => expect(newestOf(result.current[0]).code).toBe("<p>new"));

    const after: MadeFile[] = [{ ...files[0], versions: [...files[0].versions, { ...files[0].versions[0], code: "<p>new</p>", number: 2 }] }];
    rerender({ f: after, reads: 2 });
    await waitFor(() => expect(newestOf(result.current[0]).code).toBe("<p>new</p>"));
  });
});
