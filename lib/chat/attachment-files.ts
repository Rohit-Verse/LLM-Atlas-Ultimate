/**
 * Attachment bytes kept as files, not as base64 inside message rows.
 *
 * An image used to be stored as a data URL in the message row itself. Every
 * read of the conversation list's search, every past-chat index pass, every
 * fold and every edit of that row then carried megabytes of base64 it did not
 * need — and a dozen screenshots made a conversation slow to open.
 *
 * Now the row keeps `fileRef`, and the bytes live in `atlas-agent`. The
 * swap happens at the storage boundary, in a wrapper around the chat
 * repository, so everything above it — the transcript, the request builder,
 * export, fork — still sees an ordinary `dataUrl` and needs no change.
 *
 * Failure keeps data rather than losing it: if a file cannot be written, the
 * image stays inline in the row, exactly as before.
 */
import { ATTACHMENTS, BY_CONVERSATION, complete, openAgentDb, request } from "@/lib/agent-db";
import type { ChatRepo } from "./repo";
import type { Attachment, ChatMessage } from "./types";

export interface AttachmentFileStore {
  put(ref: string, conversationId: string, mime: string, bytes: Blob): Promise<void>;
  get(ref: string): Promise<Blob | undefined>;
  deleteConversation(conversationId: string): Promise<void>;
}

/** Inline images smaller than this stay in the row: a file costs more than it saves. */
export const OFFLOAD_MIN_CHARS = 2_048;

interface FileRecord {
  ref: string;
  conversationId: string;
  mime: string;
  bytes: Blob;
  size: number;
  createdAt: number;
}

export function idbAttachmentStore(): AttachmentFileStore {
  return {
    async put(ref, conversationId, mime, bytes) {
      const db = await openAgentDb();
      const tx = db.transaction(ATTACHMENTS, "readwrite");
      const rec: FileRecord = { ref, conversationId, mime, bytes, size: bytes.size, createdAt: Date.now() };
      tx.objectStore(ATTACHMENTS).put(rec);
      await complete(tx);
    },
    async get(ref) {
      const db = await openAgentDb();
      const rec = await request<FileRecord | undefined>(
        db.transaction(ATTACHMENTS, "readonly").objectStore(ATTACHMENTS).get(ref),
      );
      return rec?.bytes;
    },
    async deleteConversation(conversationId) {
      const db = await openAgentDb();
      const tx = db.transaction(ATTACHMENTS, "readwrite");
      const index = tx.objectStore(ATTACHMENTS).index(BY_CONVERSATION);
      const keys = await request(index.getAllKeys(conversationId));
      for (const k of keys) tx.objectStore(ATTACHMENTS).delete(k);
      await complete(tx);
    },
  };
}

/** In-memory, for tests. */
export function memoryAttachmentStore(): AttachmentFileStore & { size: () => number } {
  const files = new Map<string, { conversationId: string; bytes: Blob }>();
  return {
    async put(ref, conversationId, _mime, bytes) {
      files.set(ref, { conversationId, bytes });
    },
    async get(ref) {
      return files.get(ref)?.bytes;
    },
    async deleteConversation(conversationId) {
      for (const [k, v] of files) if (v.conversationId === conversationId) files.delete(k);
    },
    size: () => files.size,
  };
}

// ── data URL ⇄ Blob ─────────────────────────────────────────────────────────

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type: mime });
  const bin = atob(m[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function blobToDataUrl(blob: Blob, mime?: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime || blob.type || "application/octet-stream"};base64,${btoa(bin)}`;
}

// ── the repository wrapper ──────────────────────────────────────────────────

const offloadable = (a: Attachment) =>
  a.kind === "image" && !!a.dataUrl?.startsWith("data:") && a.dataUrl.length >= OFFLOAD_MIN_CHARS;

/** Attachments with their bytes moved to files. Leaves a failed write inline. */
async function offload(
  store: AttachmentFileStore,
  conversationId: string,
  messageId: string,
  attachments: Attachment[],
): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async (a) => {
      if (!offloadable(a)) return a;
      const blob = dataUrlToBlob(a.dataUrl!);
      if (!blob) return a;
      // By message as well as attachment: generated images are numbered from
      // zero within each message, so an attachment id alone is not unique.
      const ref = `${conversationId}/${messageId}/${a.id}`;
      try {
        await store.put(ref, conversationId, a.mime, blob);
      } catch {
        return a; // keep it inline rather than lose it
      }
      const { dataUrl: _inline, ...rest } = a;
      return { ...rest, fileRef: ref };
    }),
  );
}

/** Attachments with their bytes read back. A missing file leaves the chip, without the picture. */
async function hydrate(store: AttachmentFileStore, attachments: Attachment[]): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async (a) => {
      if (!a.fileRef || a.dataUrl) return a;
      try {
        const blob = await store.get(a.fileRef);
        return blob ? { ...a, dataUrl: await blobToDataUrl(blob, a.mime) } : a;
      } catch {
        return a;
      }
    }),
  );
}

export interface ListOptions {
  /** Read attachment files back into `dataUrl`. Off for search, which needs only text. */
  withFiles?: boolean;
}

/**
 * The chat repository, with image bytes stored as files.
 *
 * Conversations saved before this existed still have inline images. They are
 * moved to files in the background the first time they are read, one row at a
 * time, and read normally meanwhile.
 */
export function withAttachmentFiles(base: ChatRepo, store: AttachmentFileStore): ChatRepo {
  const migrating = new Set<string>();

  const migrate = (conversationId: string, rows: ChatMessage[]) => {
    for (const m of rows) {
      if (!m.attachments?.some(offloadable) || migrating.has(m.id)) continue;
      migrating.add(m.id);
      void offload(store, conversationId, m.id, m.attachments)
        .then((attachments) =>
          attachments.some((a) => a.fileRef)
            ? base.updateMessage(conversationId, m.id, { attachments })
            : undefined,
        )
        .catch(() => {
          /* stays inline; try again next time */
        })
        .finally(() => migrating.delete(m.id));
    }
  };

  const prepare = async (conversationId: string, msg: ChatMessage): Promise<ChatMessage> =>
    msg.attachments?.some(offloadable)
      ? { ...msg, attachments: await offload(store, conversationId, msg.id, msg.attachments) }
      : msg;

  return {
    remote: base.remote,
    listConversations: () => base.listConversations(),
    createConversation: (input) => base.createConversation(input),
    updateConversation: (id, patch) => base.updateConversation(id, patch),

    async deleteConversation(id) {
      await base.deleteConversation(id);
      // After the rows: a failure here leaves unreachable bytes, never a
      // conversation whose images are gone.
      await store.deleteConversation(id).catch(() => {});
    },

    async listMessages(conversationId, opts?: ListOptions) {
      const rows = await base.listMessages(conversationId);
      migrate(conversationId, rows);
      if (opts?.withFiles === false) return rows;
      return Promise.all(
        rows.map(async (m) =>
          m.attachments?.some((a) => a.fileRef && !a.dataUrl)
            ? { ...m, attachments: await hydrate(store, m.attachments) }
            : m,
        ),
      );
    },

    async addMessage(conversationId, msg) {
      await base.addMessage(conversationId, await prepare(conversationId, msg));
    },

    async updateMessage(conversationId, id, patch) {
      const attachments = patch.attachments?.some(offloadable)
        ? await offload(store, conversationId, id, patch.attachments)
        : patch.attachments;
      await base.updateMessage(conversationId, id, attachments ? { ...patch, attachments } : patch);
    },

    async updateMessages(conversationId, patches) {
      const prepared = await Promise.all(
        patches.map(async ({ id, patch }) =>
          patch.attachments?.some(offloadable)
            ? { id, patch: { ...patch, attachments: await offload(store, conversationId, id, patch.attachments) } }
            : { id, patch },
        ),
      );
      await base.updateMessages(conversationId, prepared);
    },
  };
}
