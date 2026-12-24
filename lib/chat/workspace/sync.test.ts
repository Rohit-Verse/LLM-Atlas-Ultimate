import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { listArtifactsForConversation, listVersions, pathOf, recordVersion, resetArtifactDb, softDeleteArtifact } from "../artifact-repo";
import { resetIncognito } from "../incognito";
import type { ChatMessage } from "../types";
import { resetWorkspaceRepo, workspaceRepo, workspaceSnapshot } from "./repo";
import { resetWorkspaceDb } from "./repo-idb";
import { adoptFiles, filesFromMessages, keepFile, keepVersions, restoreVersion } from "./sync";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetArtifactDb();
  resetWorkspaceDb();
  resetWorkspaceRepo();
  resetIncognito();
});

const write = async (path: string, text: string) => (await workspaceRepo()).writeFile("c", `/workspace/${path}`, text);
const now = async () => Object.fromEntries((await workspaceSnapshot("c")).files.map((f) => [f.path.replace("/workspace/", ""), f.content]));
async function versions(path: string) {
  const rec = (await listArtifactsForConversation("c")).find((r) => pathOf(r) === path);
  return rec ? (await listVersions(rec.id)).map((v) => v.code) : [];
}
const reply = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: "assistant", content, createdAt: 0, ...over });
const page = (path: string, body: string) => `\`\`\`html path="${path}"\n${body}\n\`\`\``;

describe("keepFile", () => {
  it("puts it among the files and in the history", async () => {
    await keepFile("c", { path: "index.html", code: "<title>Tips</title>", messageId: "r1" });
    expect(await now()).toEqual({ "index.html": "<title>Tips</title>" });
    const [rec] = await listArtifactsForConversation("c");
    expect(rec).toMatchObject({ kind: "html", title: "Tips" });
    expect((await listVersions(rec.id))[0]).toMatchObject({ messageId: "r1", versionNumber: 1 });
  });
});

describe("keepVersions", () => {
  it("keeps one of every file that changed since the last, and names those", async () => {
    await write("index.html", "one");
    await write("empty.css", "  ");
    expect(await keepVersions("c", "r1")).toEqual(["index.html"]);
    expect(await keepVersions("c", "r1")).toEqual([]);
    await write("index.html", "two");
    await write("app.js", "start()");
    expect((await keepVersions("c", "r2")).sort()).toEqual(["app.js", "index.html"]);
    expect(await versions("index.html")).toEqual(["one", "two"]);
    expect(await versions("empty.css")).toEqual([]);
  });

  it("adds a version when the change belongs to no reply", async () => {
    await write("index.html", "one");
    await keepVersions("c", "r1");
    await write("index.html", "mended");
    await keepVersions("c");
    expect(await versions("index.html")).toEqual(["one", "mended"]);
  });
});

describe("restoreVersion", () => {
  it("makes an earlier one the newest and keeps the ones in between", async () => {
    await keepFile("c", { path: "index.html", code: "one" });
    await keepFile("c", { path: "index.html", code: "two" });
    expect(await restoreVersion("c", "index.html", 1)).toBe(true);
    expect(await versions("index.html")).toEqual(["one", "two", "one"]);
    // What Atlas works on is what is on screen again.
    expect(await now()).toEqual({ "index.html": "one" });
  });

  it("says so when there is no such version", async () => {
    await keepFile("c", { path: "index.html", code: "one" });
    expect(await restoreVersion("c", "index.html", 4)).toBe(false);
    expect(await restoreVersion("c", "nope.html", 1)).toBe(false);
  });
});

describe("adoptFiles, for chats from before", () => {
  it("brings the newest version in where the file is missing or older", async () => {
    await recordVersion({ conversationId: "c", path: "index.html", kind: "html", lang: "html", title: "P", code: "page" });
    await adoptFiles("c");
    expect(await now()).toEqual({ "index.html": "page" });
    // One that was worked on since stays as it is.
    await write("index.html", "worked on");
    await adoptFiles("c");
    expect(await now()).toEqual({ "index.html": "worked on" });
  });

  it("gives a report that was filed as a page its own name", async () => {
    await recordVersion({ conversationId: "c", path: "index.html", kind: "document", lang: "markdown", title: "Q3", code: "# Q3" });
    await adoptFiles("c");
    expect(await now()).toEqual({ "document.md": "# Q3" });
    expect(await versions("document.md")).toEqual(["# Q3"]);
  });
});

describe("filesFromMessages, for a chat that came without its files", () => {
  const messages = [reply("r1", page("index.html", "one")), reply("bad", page("index.html", "failed"), { error: true }), reply("r2", `Changed.\n\n${page("index.html", "two")}`)];

  it("finds them, each version with its reply", async () => {
    expect(await filesFromMessages("c", messages)).toBe(true);
    expect(await versions("index.html")).toEqual(["one", "two"]);
    expect(await now()).toEqual({ "index.html": "two" });
  });

  it("leaves a chat alone that has files, or had them", async () => {
    await keepFile("c", { path: "a.html", code: "a" });
    expect(await filesFromMessages("c", messages)).toBe(false);
    await softDeleteArtifact("c", "a.html");
    await (await workspaceRepo()).removeFile("c", "/workspace/a.html");
    expect(await filesFromMessages("c", messages)).toBe(false);
    expect(await now()).toEqual({});
  });

  it("does nothing for a chat without any", async () => {
    expect(await filesFromMessages("c", [reply("r", "Hello.")])).toBe(false);
  });
});

describe("a line of the conversation that was left", () => {
  // index.html: r1 made it, r2 changed it and it was mended after that. r2 is then tried again.
  beforeEach(async () => {
    await keepFile("c", { path: "index.html", code: "one", messageId: "r1" });
    await keepFile("c", { path: "index.html", code: "two", messageId: "r2" });
    await keepFile("c", { path: "index.html", code: "two, mended" });
    await keepFile("c", { path: "extra.css", code: "p {}", messageId: "r2" });
  });
  const left = new Set(["r2"]);

  it("takes its files with it, and brings them back", async () => {
    await adoptFiles("c", left);
    expect(await now()).toEqual({ "index.html": "one" });
    expect(await versions("index.html")).toEqual(["one", "two", "two, mended"]);
    await adoptFiles("c", new Set(["r3"]));
    expect(await now()).toEqual({ "index.html": "two, mended", "extra.css": "p {}" });
  });

  it("does not count as a change of the reply that comes instead", async () => {
    await adoptFiles("c", left);
    await write("app.js", "start()");
    expect(await keepVersions("c", "r3", left)).toEqual(["app.js"]);
    await write("index.html", "three");
    expect(await keepVersions("c", "r3", left)).toEqual(["index.html"]);
    expect(await versions("index.html")).toEqual(["one", "two", "two, mended", "three"]);
  });

  it("leaves alone what was changed and not kept yet", async () => {
    await write("index.html", "in the middle of it");
    await adoptFiles("c", left);
    expect((await now())["index.html"]).toBe("in the middle of it");
  });
});
