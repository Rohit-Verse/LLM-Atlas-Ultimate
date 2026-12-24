import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { listArtifactsForConversation, listVersions, pathOf, renameArtifact, resetArtifactDb, softDeleteArtifact, storageGet, storageSet } from "../artifact-repo";
import { listBlobs, readBlob, resetBlobDb, writeBlob } from "../files/blob-repo";
import { ARTIFACTS, getAll, openChatDb, WORKSPACE_FILES } from "../idb";
import { markTemporary, resetIncognito } from "../incognito";
import { copyFiles } from "./copy";
import { resetWorkspaceRepo, workspaceRepo, workspaceSnapshot } from "./repo";
import { resetWorkspaceDb } from "./repo-idb";
import { keepFile } from "./sync";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetArtifactDb();
  resetWorkspaceDb();
  resetWorkspaceRepo();
  resetBlobDb();
  resetIncognito();
});

const keep = (path: string, code: string, messageId?: string) => keepFile("a", { path, code, messageId });
const filesOf = async (chat: string) => Object.fromEntries((await workspaceSnapshot(chat)).files.map((f) => [f.path.replace("/workspace/", ""), f.content]));
async function historyOf(chat: string) {
  const rows = await listArtifactsForConversation(chat);
  return Object.fromEntries(await Promise.all(rows.map(async (r) => [pathOf(r), (await listVersions(r.id)).map((v) => [v.versionNumber, v.code, v.messageId])] as const)));
}

describe("copying the files of a chat", () => {
  it("brings all of it, and leaves the first chat as it was", async () => {
    await keep("index.html", "one", "r1");
    await keep("index.html", "two", "r2");
    await keep("styles.css", "body{}", "r2");
    const repo = await workspaceRepo();
    await repo.replaceTasks("a", [{ id: "t", conversationId: "a", title: "Build it", status: "done", order: 0 }]);
    await writeBlob("a", "report.xlsx", new Uint8Array([1, 2]).buffer);

    await copyFiles("a", "b");
    expect(await filesOf("b")).toEqual({ "index.html": "two", "styles.css": "body{}" });
    // A copy without its messages has no reply that a version could belong to.
    expect(await historyOf("b")).toEqual({ "index.html": [[1, "one", undefined], [2, "two", undefined]], "styles.css": [[1, "body{}", undefined]] });
    expect((await workspaceSnapshot("b")).tasks).toMatchObject([{ conversationId: "b", title: "Build it", status: "done" }]);
    expect((await listBlobs("b")).map((f) => f.path)).toEqual(["report.xlsx"]);
    expect((await readBlob("b", "report.xlsx"))?.bytes.byteLength).toBe(2);

    await (await workspaceRepo()).writeFile("b", "/workspace/index.html", "three");
    expect(await filesOf("a")).toMatchObject({ "index.html": "two" });
    expect((await historyOf("a"))["index.html"]).toEqual([[1, "one", "r1"], [2, "two", "r2"]]);
  });

  it("stops where the copied messages stop", async () => {
    await keep("index.html", "one", "r1");
    await keep("index.html", "one, mended");
    await keep("index.html", "two", "r2");
    await keep("index.html", "two, changed by hand");
    await keep("later.css", "body{}", "r2");

    await copyFiles("a", "b", new Map([["q1", "nq1"], ["r1", "nr1"]]));
    expect(await filesOf("b")).toEqual({ "index.html": "one, mended" });
    expect(await historyOf("b")).toEqual({ "index.html": [[1, "one", "nr1"], [2, "one, mended", undefined]] });
  });

  it("gives a page its own copy of what it saved", async () => {
    await keep("index.html", "one", "r1");
    const [original] = await listArtifactsForConversation("a");
    await storageSet(original.id, "score", 1);
    await copyFiles("a", "b");
    const [copy] = await listArtifactsForConversation("b");
    expect(copy.id).not.toBe(original.id);
    await storageSet(copy.id, "score", 99);
    expect([await storageGet(original.id, "score"), await storageGet(copy.id, "score")]).toEqual([1, 99]);
  });

  it("brings files by the name they have now, and none that were deleted", async () => {
    await keep("index.html", "page");
    await keep("styles.css", "css");
    await keep("old.js", "js");
    await renameArtifact("a", "styles.css", "css/main.css");
    await softDeleteArtifact("a", "old.js");
    const repo = await workspaceRepo();
    await repo.removeFile("a", "/workspace/styles.css");
    await repo.removeFile("a", "/workspace/old.js");
    await repo.writeFile("a", "/workspace/css/main.css", "css");
    await copyFiles("a", "b");
    expect(Object.keys(await historyOf("b")).sort()).toEqual(["css/main.css", "index.html"]);
    expect(Object.keys(await filesOf("b")).sort()).toEqual(["css/main.css", "index.html"]);
  });

  it("stores nothing of a copy that is temporary", async () => {
    await keep("index.html", "one", "r1");
    markTemporary("b");
    await copyFiles("a", "b");
    expect(await filesOf("b")).toEqual({ "index.html": "one" });
    const db = await openChatDb();
    expect(await getAll(db, ARTIFACTS)).toHaveLength(1);
    expect((await getAll<{ conversationId: string }>(db, WORKSPACE_FILES)).map((f) => f.conversationId)).toEqual(["a"]);
  });

  it("does nothing for a chat that made nothing, or onto itself", async () => {
    await copyFiles("a", "b");
    expect(await filesOf("b")).toEqual({});
    await keep("index.html", "one");
    await copyFiles("a", "a");
    expect(await listArtifactsForConversation("a")).toHaveLength(1);
  });
});
