import { filesIn } from "@/lib/chat/artifact-extract";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { listArtifactsForConversation, listVersions, pathOf, resetArtifactDb } from "@/lib/chat/artifact-repo";
import { resetWorkspaceRepo, workspaceRepo, workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { resetWorkspaceDb } from "@/lib/chat/workspace/repo-idb";
import { afterTurn, type AfterTurnInput } from "./after-turn";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetArtifactDb();
  resetWorkspaceDb();
  resetWorkspaceRepo();
});

const page = (body: string) => `\`\`\`html path="index.html"\n<!doctype html><title>Tips</title><p>${body}</p>\n\`\`\``;
async function versions(chat: string, path: string) {
  const rec = (await listArtifactsForConversation(chat)).find((r) => pathOf(r) === path);
  return rec ? listVersions(rec.id) : [];
}
const input = (over: Partial<AfterTurnInput>): AfterTurnInput => ({
  convId: "c1",
  asstId: "a1",
  finalText: "Done.",
  index: null,
  ...over,
});

describe("once an answer has ended", () => {
  it("keeps a page that was written before the last tool call", async () => {
    const changed = await afterTurn(input({ finalText: "I checked it.", files: filesIn(page("one")) }));
    expect(changed).toEqual(["index.html"]);
    expect(await versions("c1", "index.html")).toMatchObject([{ title: "Tips", messageId: "a1", code: expect.stringContaining("<p>one</p>") }]);
    // Atlas works on the same file from here on.
    expect((await workspaceSnapshot("c1")).files.map((f) => f.path)).toEqual(["/workspace/index.html"]);
  });

  it("keeps a page as its tool left it when it is printed again, shortened", async () => {
    const whole = `<title>Tips</title><p>all of it</p>${"<p>and more</p>".repeat(9)}`;
    await (await workspaceRepo()).writeFile("c1", "/workspace/index.html", whole);
    const changed = await afterTurn(input({ finalText: page("shortened"), toolWrote: ["index.html"] }));
    expect(changed).toEqual(["index.html"]);
    expect((await versions("c1", "index.html")).map((v) => v.code)).toEqual([whole]);
  });

  it("keeps what a tool changed in the place of the version from before", async () => {
    await afterTurn(input({ asstId: "a1", finalText: page("one") }));
    const repo = await workspaceRepo();
    await repo.writeFile("c1", "/workspace/index.html", "<title>Tips</title><p>two</p>");
    expect(await afterTurn(input({ asstId: "a2", finalText: "Done." }))).toEqual(["index.html"]);
    expect((await versions("c1", "index.html")).map((v) => v.messageId)).toEqual(["a1", "a2"]);
  });

  it("says that nothing changed when nothing did", async () => {
    await afterTurn(input({ asstId: "a1", finalText: page("one") }));
    expect(await afterTurn(input({ asstId: "a2", finalText: "It is a tip calculator." }))).toEqual([]);
  });

  it("marks a page whose end is missing", async () => {
    await afterTurn(input({ finalText: '```html path="index.html"\n<!doctype html><p>half' }));
    expect(await versions("c1", "index.html")).toMatchObject([{ truncated: true }]);
  });
});
