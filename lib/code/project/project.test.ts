import { beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import {
  applyFileChanges,
  createProject,
  deleteProject,
  deleteSession,
  getCheckpoint,
  getProject,
  listCheckpoints,
  listProjects,
  listSessions,
  readProjectFiles,
  replaceProjectFiles,
  resetCodeDb,
  saveCheckpoint,
  saveSession,
  updateProject,
  type TaskMeta,
} from "./repo";
import { fromBytes, isTextPath, looksBinary, normalizeProjectPath } from "./files";
import { persistWorkspace } from "./persist";
import { createMemoryWorkspace } from "../workspace";
import { needsInstall, PROJECT_TEMPLATES } from "./templates";

const task = (id: string, projectId: string, updatedAt: number): TaskMeta => ({
  id, projectId, updatedAt, createdAt: 0, name: id, modelId: "m", mode: "acceptEdits",
});
const row = (t: TaskMeta) => ({ id: t.id, projectId: t.projectId, updatedAt: t.updatedAt, meta: t, state: { big: "x" } });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetCodeDb();
});

describe("project files", () => {
  it("treats source files of every language as text, and media as binary", () => {
    for (const p of ["main.go", "lib.rs", "App.java", "Makefile", "Dockerfile", ".env", "x.kt", "a.swift"]) {
      expect(isTextPath(p)).toBe(true);
    }
    for (const p of ["logo.png", "font.woff2", "a.zip", "app.wasm"]) expect(isTextPath(p)).toBe(false);
  });

  it("sniffs bytes the way git does", () => {
    expect(looksBinary(new TextEncoder().encode("hello\n"))).toBe(false);
    expect(looksBinary(new Uint8Array([0x68, 0, 0x69]))).toBe(true);
    expect(fromBytes("a.txt", new TextEncoder().encode("hi"))).toBe("hi");
    expect(fromBytes("a.png", new Uint8Array([1, 2]))).toBeInstanceOf(Uint8Array);
  });

  it("keeps paths inside the project", () => {
    expect(normalizeProjectPath("./src//a.ts")).toBe("src/a.ts");
    expect(normalizeProjectPath("/src\\b.ts")).toBe("src/b.ts");
    expect(() => normalizeProjectPath("../etc/passwd")).toThrow();
    expect(() => normalizeProjectPath("a/../../b")).toThrow();
    expect(() => normalizeProjectPath("")).toThrow();
  });
});

describe("atlas-code repo", () => {
  it("creates, lists and deletes a project with its files", async () => {
    await createProject({ id: "p1", name: "One", origin: "node", files: { "a.js": "1", "b/c.js": "22" }, now: 1 });
    await createProject({ id: "p2", name: "Two", origin: "empty", files: {}, now: 2 });
    expect((await listProjects()).map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(await getProject("p1")).toMatchObject({ fileCount: 2, bytes: 3 });
    expect(await readProjectFiles("p1")).toEqual({ "a.js": "1", "b/c.js": "22" });

    await saveSession(row(task("s1", "p1", 1)));
    await deleteProject("p1");
    expect(await getProject("p1")).toBeUndefined();
    expect(await readProjectFiles("p1")).toEqual({});
    expect(await listSessions("p1")).toEqual([]);
    expect(await readProjectFiles("p2")).toEqual({});
  });

  it("lists a project's tasks without what was said in them", async () => {
    await createProject({ id: "p", name: "P", origin: "x", files: {} });
    await saveSession(row(task("s1", "p", 1)));
    await saveSession(row(task("s2", "p", 5)));
    await saveSession(row({ ...task("s1", "p", 9), name: "Renamed" }));
    const names = async () => (await listProjects())[0].tasks?.map((t) => t.name);
    expect(await names()).toEqual(["Renamed", "s2"]);
    await deleteSession("s1");
    expect(await names()).toEqual(["s2"]);
  });

  it("fills in the tasks of a project from before they were listed", async () => {
    await createProject({ id: "p", name: "P", origin: "x", files: {} });
    await updateProject("p", { tasks: undefined });
    await saveSession(row(task("s1", "p", 1)));
    expect((await getProject("p"))?.tasks).toBeUndefined();
    expect((await listProjects())[0].tasks?.map((t) => t.id)).toEqual(["s1"]);
    expect((await getProject("p"))?.tasks).toHaveLength(1);
  });

  it("applies writes and deletions and keeps the counts right", async () => {
    await createProject({ id: "p", name: "P", origin: "x", files: { "a.js": "aa" } });
    await applyFileChanges("p", { "a.js": null, "b.js": "bbb", "img.png": new Uint8Array([1, 2, 3, 4]) });
    expect(await getProject("p")).toMatchObject({ fileCount: 2, bytes: 7 });
    const files = await readProjectFiles("p");
    expect(Object.keys(files).sort()).toEqual(["b.js", "img.png"]);
    expect(files["img.png"]).toBeInstanceOf(Uint8Array);

    await replaceProjectFiles("p", { "z.js": "z" });
    expect(await readProjectFiles("p")).toEqual({ "z.js": "z" });
    expect(await getProject("p")).toMatchObject({ fileCount: 1, bytes: 1 });
  });

  it("keeps a bounded number of checkpoints, newest first", async () => {
    await createProject({ id: "p", name: "P", origin: "x", files: {} });
    for (let i = 0; i < 5; i++) {
      await saveCheckpoint(
        { id: `c${i}`, projectId: "p", sessionId: null, turnId: null, label: `${i}`, ts: i, files: {}, paths: [], historyLength: null },
        3,
      );
    }
    expect((await listCheckpoints("p")).map((c) => c.id)).toEqual(["c4", "c3", "c2"]);
    expect(await getCheckpoint("c0")).toBeUndefined();
  });
});

describe("persistWorkspace", () => {
  it("writes edits through and saves what a command changed", async () => {
    const saved: Record<string, unknown>[] = [];
    const inner = createMemoryWorkspace({ "a.js": "1", "node_modules/x/index.js": "dep" });
    const ws = persistWorkspace(inner, { "a.js": "1" }, async (c) => void saved.push(c), { delayMs: 5 });

    await ws.writeFile("b.js", "2");
    await ws.writeFile("b.js", "3");
    await ws.flush();
    expect(saved).toEqual([{ "b.js": "3" }]);

    // Something outside the tools changed the files (a formatter, a generator).
    await inner.writeFile("c.js", "made by a command");
    await inner.deleteFile("a.js");
    const changed = await ws.reconcile();
    expect(changed.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "a.js", before: "1", after: null },
      { path: "c.js", before: null, after: "made by a command" },
    ]);
    expect(saved[1]).toEqual({ "c.js": "made by a command", "a.js": null });

    // Nothing changed: nothing saved. Dependencies are never persisted.
    expect(await ws.reconcile()).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain("node_modules");
  });

  it("reports what reached storage", async () => {
    const ws = persistWorkspace(createMemoryWorkspace({}), {}, async () => {}, { delayMs: 1 });
    const seen: (string[] | null)[] = [];
    ws.onPersisted((p) => seen.push(p));
    await ws.writeFile("x.txt", "x");
    await ws.flush();
    expect(seen).toEqual([["x.txt"]]);
  });
});

describe("templates", () => {
  it("each has notes for the agent, and only real dependencies need an install", () => {
    for (const t of PROJECT_TEMPLATES) if (t.id !== "empty") expect(t.files["ATLAS.md"]).toBeTruthy();
    const react = PROJECT_TEMPLATES.find((t) => t.id === "react-vite")!;
    expect(needsInstall(react.files["package.json"], false)).toBe(true);
    expect(needsInstall(react.files["package.json"], true)).toBe(false);
    const node = PROJECT_TEMPLATES.find((t) => t.id === "node")!;
    expect(needsInstall(node.files["package.json"], false)).toBe(false);
  });
});

describe("checkpoints and rewind", () => {
  it("restores captured files and deletes only files the checkpoint never had", async () => {
    const { captureCheckpoint, planRestore } = await import("./checkpoint");
    const big = "x".repeat(30_000_000);
    const cp = captureCheckpoint({
      id: "c",
      projectId: "p",
      sessionId: null,
      turnId: null,
      label: "turn",
      historyLength: 0,
      files: { "a.js": "1", "video.bin": big },
    });
    // The big file is known but not captured.
    expect(cp.paths).toEqual(["a.js", "video.bin"]);
    expect(Object.keys(cp.files)).toEqual(["a.js"]);
    const plan = planRestore({ "a.js": "2", "video.bin": big, "new.js": "n" }, cp);
    expect(plan.write).toEqual({ "a.js": "1" });
    expect(plan.remove).toEqual(["new.js"]);
    expect(plan.untouched).toEqual(["video.bin"]);
  });

  it("cuts the conversation back to before a turn", async () => {
    const { rewindConversation } = await import("./checkpoint");
    const trace = [{ id: "u1" }, { id: "a1" }, { id: "u2" }, { id: "a2" }];
    const history = ["u1", "a1", "u2", "tool", "a2"];
    expect(rewindConversation(trace, history, "u2", 2)).toEqual({ trace: [{ id: "u1" }, { id: "a1" }], history: ["u1", "a1"] });
    expect(rewindConversation(trace, history, "missing", 2)).toBeNull();
  });
});

describe("import and export", () => {
  it("round-trips a project through a zip, keeping binary files as bytes", async () => {
    const { filesFromZip, projectZip } = await import("./transfer");
    const zip = projectZip("My App", { "src/a.js": "x", "logo.png": new Uint8Array([137, 80, 78, 71, 0]) });
    const back = filesFromZip(zip);
    expect(back.stripped).toBe("My-App");
    expect(back.files["src/a.js"]).toBe("x");
    expect(back.files["logo.png"]).toBeInstanceOf(Uint8Array);
  });

  it("drops dependencies and git internals from an import", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const { filesFromZip, nameFrom } = await import("./transfer");
    const zip = zipSync({
      "repo-abc1234/package.json": strToU8("{}"),
      "repo-abc1234/node_modules/x/index.js": strToU8("dep"),
      "repo-abc1234/.git/HEAD": strToU8("ref"),
      "repo-abc1234/src/main.go": strToU8("package main"),
    });
    const r = filesFromZip(zip);
    expect(Object.keys(r.files).sort()).toEqual(["package.json", "src/main.go"]);
    expect(nameFrom("owner-repo-abc1234.zip")).toBe("owner repo");
    expect(() => filesFromZip(new Uint8Array([1, 2, 3]))).toThrow(/not a readable zip/);
  });
});
