import { describe, expect, it, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { resetAgentDb } from "@/lib/agent-db";
import {
  attachedFile,
  blobToDataUrl,
  dataUrlToBlob,
  idbAttachmentStore,
  memoryAttachmentStore,
  OFFLOAD_MIN_CHARS,
  withAttachmentFiles,
} from "./attachment-files";
import type { ChatRepo } from "./repo";
import type { Attachment, ChatMessage } from "./types";

/** A big enough PNG-ish data URL to be moved to a file. */
const BIG = `data:image/png;base64,${btoa("x".repeat(OFFLOAD_MIN_CHARS * 2))}`;

const image = (id: string, dataUrl = BIG): Attachment => ({
  id,
  name: `${id}.png`,
  kind: "image",
  mime: "image/png",
  size: 10,
  dataUrl,
});

const msg = (id: string, attachments?: Attachment[]): ChatMessage =>
  ({ id, role: "user", content: "look", createdAt: 1, attachments }) as ChatMessage;

/** A repository that only remembers rows, like the IndexedDB driver does. */
function rowRepo() {
  const rows = new Map<string, ChatMessage>();
  const repo: ChatRepo = {
    remote: false,
    listConversations: async () => [],
    createConversation: async () => {},
    updateConversation: async () => {},
    deleteConversation: async () => {
      rows.clear();
    },
    listMessages: async () => [...rows.values()].map((m) => structuredClone(m)),
    addMessage: async (_c, m) => {
      rows.set(m.id, structuredClone(m));
    },
    updateMessage: async (_c, id, patch) => {
      const cur = rows.get(id);
      if (cur) rows.set(id, { ...cur, ...patch });
    },
    updateMessages: async () => {},
  };
  return { repo, rows };
}

describe("data URL round trip", () => {
  it("survives bytes, mime and all", async () => {
    const blob = dataUrlToBlob(BIG)!;
    expect(blob.type).toBe("image/png");
    expect(await blobToDataUrl(blob)).toBe(BIG);
  });
});

describe("withAttachmentFiles", () => {
  it("stores the bytes as a file and only a reference in the row", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [image("a")]));
    const row = rows.get("m1")!;
    expect(row.attachments![0].dataUrl).toBeUndefined();
    expect(row.attachments![0].fileRef).toBe("c1/m1/a");
    expect(store.size()).toBe(1);
  });

  it("gives the app back an ordinary data URL", async () => {
    const { repo } = rowRepo();
    const r = withAttachmentFiles(repo, memoryAttachmentStore());
    await r.addMessage("c1", msg("m1", [image("a")]));
    const [m] = await r.listMessages("c1");
    expect(m.attachments![0].dataUrl).toBe(BIG);
  });

  it("skips reading files back when only the text is wanted", async () => {
    const { repo } = rowRepo();
    const r = withAttachmentFiles(repo, memoryAttachmentStore());
    await r.addMessage("c1", msg("m1", [image("a")]));
    const [m] = await r.listMessages("c1", { withFiles: false });
    expect(m.attachments![0].dataUrl).toBeUndefined();
  });

  it("leaves tiny images and other kinds inline", async () => {
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, memoryAttachmentStore());
    const tiny = image("t", "data:image/png;base64,AAAA");
    const pdf: Attachment = { id: "p", name: "a.pdf", kind: "pdf", mime: "application/pdf", size: 1, text: "hi" };
    await r.addMessage("c1", msg("m1", [tiny, pdf]));
    expect(rows.get("m1")!.attachments).toEqual([tiny, pdf]);
  });

  it("keeps the image inline when the file cannot be written", async () => {
    const { repo, rows } = rowRepo();
    const broken = { ...memoryAttachmentStore(), put: async () => Promise.reject(new Error("quota")) };
    await withAttachmentFiles(repo, broken).addMessage("c1", msg("m1", [image("a")]));
    expect(rows.get("m1")!.attachments![0].dataUrl).toBe(BIG);
  });

  it("moves an old inline image to a file the first time it is read", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    rows.set("old", msg("old", [image("a")]));
    const r = withAttachmentFiles(repo, store);
    const [m] = await r.listMessages("c1");
    expect(m.attachments![0].dataUrl).toBe(BIG);
    await new Promise((res) => setTimeout(res, 0));
    await new Promise((res) => setTimeout(res, 0));
    expect(rows.get("old")!.attachments![0].fileRef).toBe("c1/old/a");
    expect(rows.get("old")!.attachments![0].dataUrl).toBeUndefined();
  });

  it("deletes a conversation's files with it", async () => {
    const store = memoryAttachmentStore();
    const { repo } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [image("a")]));
    await r.deleteConversation("c1");
    expect(store.size()).toBe(0);
  });
});

describe("files that are not pictures", () => {
  const table = (over: Partial<Attachment> = {}): Attachment => ({ id: "t", name: "sales.csv", kind: "csv", mime: "text/csv", size: 9, text: "a,b", more: "9 more lines", file: new Blob(["a,b\n1,2\n"]), ...over });

  it("are stored whole, with only their text in the row", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [table()]));
    expect(rows.get("m1")!.attachments).toEqual([{ id: "t", name: "sales.csv", kind: "csv", mime: "text/csv", size: 9, text: "a,b", more: "9 more lines", fileRef: "c1/m1/t" }]);
    const [m] = await r.listMessages("c1");
    expect(m.attachments![0].dataUrl).toBeUndefined();
    expect(await (await attachedFile(m.attachments![0], store))!.text()).toBe("a,b\n1,2\n");
  });

  it("leave their text behind when they cannot be stored", async () => {
    const { repo, rows } = rowRepo();
    const broken = { ...memoryAttachmentStore(), put: async () => Promise.reject(new Error("quota")) };
    await withAttachmentFiles(repo, broken).addMessage("c1", msg("m1", [table()]));
    expect(rows.get("m1")!.attachments![0]).toMatchObject({ text: "a,b" });
    expect(rows.get("m1")!.attachments![0].file).toBeUndefined();
  });

  it("belong to a copied chat too, whatever becomes of the first", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [table()]));
    await r.addMessage("c2", msg("n1", rows.get("m1")!.attachments));
    expect(rows.get("n1")!.attachments![0].fileRef).toBe("c2/n1/t");
    await store.deleteConversation("c1");
    expect(await (await attachedFile(rows.get("n1")!.attachments![0], store))!.text()).toBe("a,b\n1,2\n");
  });

  it("are shared by the versions of one message", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [table()]));
    await r.addMessage("c1", msg("m2", rows.get("m1")!.attachments));
    expect(rows.get("m2")!.attachments![0].fileRef).toBe("c1/m1/t");
    expect(store.size()).toBe(1);
  });

  it("are what their text says when they are from before files were kept", async () => {
    const old = table({ kind: "text", file: undefined, more: undefined });
    expect(await (await attachedFile(old, memoryAttachmentStore()))!.text()).toBe("a,b");
    expect(await attachedFile({ ...old, kind: "pdf" }, memoryAttachmentStore())).toBeUndefined();
  });
});

describe("a large picture", () => {
  const photo = () => ({ ...image("p"), file: new Blob(["the whole photo"]) });

  it("is shown small and kept whole", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    const r = withAttachmentFiles(repo, store);
    await r.addMessage("c1", msg("m1", [photo()]));
    expect(rows.get("m1")!.attachments![0].dataUrl).toBeUndefined();
    const [m] = await r.listMessages("c1");
    expect(m.attachments![0].dataUrl).toBe(BIG);
    expect(await (await attachedFile(m.attachments![0], store))!.text()).toBe("the whole photo");
    // Written back as it is read, neither takes the place of the other.
    await r.updateMessage("c1", "m1", { attachments: m.attachments });
    expect(await (await store.get("c1/m1/p"))!.text()).toBe("the whole photo");
  });

  it("stays in the row for whoever is signed in, so that another device can show it", async () => {
    const store = memoryAttachmentStore();
    const { repo, rows } = rowRepo();
    await withAttachmentFiles({ ...repo, remote: true }, store).addMessage("c1", msg("m1", [photo()]));
    expect(rows.get("m1")!.attachments![0]).toMatchObject({ dataUrl: BIG, fileRef: "c1/m1/p" });
    expect(store.size()).toBe(1);
  });
});

describe("idbAttachmentStore", () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    resetAgentDb();
  });

  it("writes, reads and deletes by conversation in atlas-agent", async () => {
    const s = idbAttachmentStore();
    await s.put("c1/m/a", "c1", "image/png", new Blob(["one"]));
    await s.put("c2/m/b", "c2", "image/png", new Blob(["two"]));
    expect(await (await s.get("c1/m/a"))!.text()).toBe("one");
    await s.deleteConversation("c1");
    expect(await s.get("c1/m/a")).toBeUndefined();
    expect(await (await s.get("c2/m/b"))!.text()).toBe("two");
  });
});
