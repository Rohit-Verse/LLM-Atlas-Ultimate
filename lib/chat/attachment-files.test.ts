import { describe, expect, it, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { resetAgentDb } from "@/lib/agent-db";
import {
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
