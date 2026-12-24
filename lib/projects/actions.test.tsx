import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { resetAgentDb } from "@/lib/agent-db";
import { createProject, getProject, listProjects, resetCodeDb } from "@/lib/code/project/repo";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { addProjectFiles, codeFor, deleteWholeProject, readProjectFiles, removeProjectFile, renameProject } from "./actions";
import { filesOfProject } from "./files";
import { joinProjects } from "./join";

const store = () => useProjectsStore.getState();
/** The test browser's own files cannot be read. */
const bytes = (name: string, content: Uint8Array): File => Object.assign(new File([content as BlobPart], name, { type: "text/plain" }), { arrayBuffer: async () => content.slice().buffer });
const file = (name: string, text: string) => bytes(name, new TextEncoder().encode(text));

beforeEach(() => {
  localStorage.clear();
  useProjectsStore.setState({ projects: [] });
  useCodeIndex.setState({ projects: null, error: null });
  resetAgentDb();
  resetCodeDb();
});

describe("the files of a project", () => {
  it("are kept whole, however long, and not in the record", async () => {
    const id = store().create("Law");
    const long = "clause\n".repeat(60_000);
    expect(await addProjectFiles(id, [file("contract.txt", long)])).toEqual([]);
    expect((await readProjectFiles(id))[0].text).toBe(long);
    expect(store().projects[0].files[0]).toMatchObject({ name: "contract.txt", chars: long.length });
    expect(localStorage.getItem("atlas-chat-projects")!.length).toBeLessThan(1_000);
  });

  it("are replaced by a newer one of the same name", async () => {
    const id = store().create("Notes");
    await addProjectFiles(id, [file("a.txt", "old"), file("b.txt", "other")]);
    await addProjectFiles(id, [file("a.txt", "new")]);
    expect((await readProjectFiles(id)).map((f) => [f.name, f.text])).toEqual([["b.txt", "other"], ["a.txt", "new"]]);
    expect(await filesOfProject(id)).toHaveLength(2);
  });

  it("are gone when they are taken out, and what has no text is refused with the reason", async () => {
    const id = store().create("Notes");
    await addProjectFiles(id, [file("a.txt", "x")]);
    await removeProjectFile(id, store().projects[0].files[0].id);
    expect(await filesOfProject(id)).toEqual([]);
    const refused = await addProjectFiles(id, [bytes("clip.bin", new Uint8Array([0, 1, 2, 0, 255, 0]))]);
    expect(refused).toEqual(["clip.bin has no text in it to search"]);
  });
});

describe("projects from before", () => {
  it("keep everything they had, and their files move out of the record", async () => {
    localStorage.setItem(
      "atlas-chat-projects",
      JSON.stringify({ state: { projects: [{ id: "p1", name: "Old", instructions: "Be brief", files: [{ id: "f1", name: "a.md", text: "Hello" }, { id: "f2", name: "b.md", text: "x".repeat(20_000) }], createdAt: 1, updatedAt: 1 }] }, version: 0 }),
    );
    await useProjectsStore.persist.rehydrate();
    expect(store().projects[0]).toMatchObject({ name: "Old", instructions: "Be brief", notes: [] });
    expect((await readProjectFiles("p1")).map((f) => f.text.length)).toEqual([5, 20_000]);
    const [a, b] = store().projects[0].files;
    expect(a).toEqual({ id: "f1", name: "a.md", chars: 5 });
    expect(b).toMatchObject({ cut: true });
    expect(await filesOfProject("p1")).toHaveLength(2);
  });
});

// Making code loads the whole of it, which takes a while on a busy computer.
describe("a project and its code", { timeout: 30_000 }, () => {
  it("are one: made on demand under one id, renamed and deleted together", async () => {
    const id = store().create("Shop");
    await codeFor(id);
    await codeFor(id);
    await useCodeIndex.getState().load();
    expect((await listProjects()).filter((p) => p.id === id)).toHaveLength(1);
    await renameProject(id, "Corner shop");
    expect((await getProject(id))?.name).toBe("Corner shop");
    expect(joinProjects(store().projects, useCodeIndex.getState().projects!)).toMatchObject([{ id, name: "Corner shop", code: { id } }]);
    await deleteWholeProject(id);
    expect(await getProject(id)).toBeUndefined();
    expect(store().projects).toEqual([]);
  });

  it("shows one that only has code, and gives it a record when there is something to say", async () => {
    await createProject({ id: "c1", name: "Snake", origin: "empty", files: {} });
    await useCodeIndex.getState().load();
    const [p] = joinProjects([], useCodeIndex.getState().projects!);
    expect(p).toMatchObject({ id: "c1", name: "Snake", instructions: "", files: [] });
    store().ensure("c1", p.name);
    store().remember("c1", "Use arrow keys");
    store().remember("c1", "use arrow keys ");
    expect(joinProjects(store().projects, useCodeIndex.getState().projects!)).toMatchObject([{ id: "c1", notes: [{ text: "Use arrow keys" }] }]);
    await deleteWholeProject("c1");
  });
});
