import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetAgentDb } from "@/lib/agent-db";
import type { Attachment, ChatMessage } from "../types";
import { resetWorkspaceRepo, workspaceRepo } from "../workspace/repo";
import { resetBlobDb, writeBlob } from "./blob-repo";
import { attachedTo, filesOfChat } from "./chat-files";

const att = (name: string, content: string): Attachment => ({ id: name + content, name, kind: "csv", mime: "text/csv", size: content.length, file: new Blob([content]) });
const said = async (files: Awaited<ReturnType<typeof filesOfChat>>) =>
  Object.fromEntries(await Promise.all(files.map(async (f) => [f.path, f.text ?? (await f.blob!.text())])));
const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetAgentDb();
  resetBlobDb();
  resetWorkspaceRepo();
});

describe("the files of a chat", () => {
  it("are what was attached, what tools made and what was written", async () => {
    await writeBlob("c1", "report.xlsx", bytes("sheet"));
    await writeBlob("c2", "other.xlsx", bytes("not this chat's"));
    await (await workspaceRepo()).writeFile("c1", "/workspace/data/notes.md", "# Notes");
    const files = await filesOfChat("c1", [{ file: att("sales.csv", "a,b"), at: 1 }]);
    expect(await said(files)).toEqual({ "sales.csv": "a,b", "report.xlsx": "sheet", "data/notes.md": "# Notes" });
  });

  it("are the newest where a name was used again", async () => {
    vi.useFakeTimers({ now: 100, toFake: ["Date"] });
    await writeBlob("c3", "sales.xlsx", bytes("with a total"));
    vi.useRealTimers();
    const before = { file: att("sales.xlsx", "as attached"), at: 50 };
    expect(await said(await filesOfChat("c3", [before]))).toEqual({ "sales.xlsx": "with a total" });
    const after = { file: att("sales.xlsx", "attached again"), at: 150 };
    expect(await said(await filesOfChat("c3", [before, after]))).toEqual({ "sales.xlsx": "attached again" });
  });

  it("are not those of a reply that was tried again", async () => {
    await writeBlob("c5", "first.xlsx", bytes("1"), "r1");
    await writeBlob("c5", "second.xlsx", bytes("2"), "r1-again");
    expect((await filesOfChat("c5", [], new Set(["r1"]))).map((f) => f.path)).toEqual(["second.xlsx"]);
    expect((await filesOfChat("c5", [])).map((f) => f.path)).toEqual(["first.xlsx", "second.xlsx"]);
  });

  it("leave out what is not on this device", async () => {
    const elsewhere = { ...att("sales.csv", ""), file: undefined, fileRef: "c4/m1/x" };
    expect(await filesOfChat("c4", [{ file: elsewhere, at: 1 }])).toEqual([]);
  });

  it("know when each was attached", () => {
    const a = att("a.csv", "1");
    const path = [
      { id: "m1", role: "user", content: "", createdAt: 7, attachments: [a, { ...a, id: "bad", failed: true }] },
      { id: "m2", role: "assistant", content: "", createdAt: 8 },
    ] as ChatMessage[];
    expect(attachedTo(path)).toEqual([{ file: a, at: 7 }]);
  });
});
