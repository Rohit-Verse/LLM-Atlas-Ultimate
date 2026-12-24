/**
 * Attached files kept as files, not inside the messages.
 *
 * A message row is read by the search, the past-chat index, every fold and
 * every edit. With the bytes in it each of them would carry megabytes it does
 * not need. The row keeps a `fileRef`; the file is in `atlas-agent`.
 *
 * It happens in a wrapper around the chat's storage, so everything above it
 * sees a picture as an ordinary `dataUrl`. Any other file is only read when
 * somebody asks for it (`attachedFile`).
 *
 * A picture that cannot be written stays in its row rather than being lost.
 */
import { ATTACHMENTS, BY_CONVERSATION, complete, openAgentDb, request } from "@/lib/agent-db";
import type { ChatRepo } from "./repo";
import type { Attachment, ChatMessage } from "./types";

export interface AttachmentFileStore {
  put(ref: string, conversationId: string, mime: string, bytes: Blob): Promise<void>;
  get(ref: string): Promise<Blob | undefined>;
  deleteConversation(conversationId: string): Promise<void>;
}

/** Pictures smaller than this stay in the row: a file costs more than it saves. */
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

/** What was attached, whole. Nothing on another device, or for a file from before they were kept that was not plain text. */
export async function attachedFile(a: Attachment, store: AttachmentFileStore = idbAttachmentStore()): Promise<Blob | undefined> {
  if (a.file) return a.file;
  const stored = a.fileRef && (await store.get(a.fileRef).catch(() => undefined));
  if (stored) return stored;
  if (a.dataUrl) return dataUrlToBlob(a.dataUrl) ?? undefined;
  return !a.failed && !a.more && a.text && (a.kind === "text" || a.kind === "code") ? new Blob([a.text], { type: a.mime }) : undefined;
}

// ── The wrapper around the storage ──────────────────────────────────────────

/** The smaller copy of a large picture, which is the one that is shown and sent. */
const SMALLER = "/small";

const inTheWay = (a: Attachment) => !!a.dataUrl?.startsWith("data:") && a.dataUrl.length >= OFFLOAD_MIN_CHARS;

/**
 * The attachments as their row keeps them, with the files put away.
 *
 * `picturesInRow`: a signed-in person's pictures ride in their synced rows, so
 * that another device can show them.
 */
async function offload(store: AttachmentFileStore, conversationId: string, messageId: string, attachments: Attachment[], picturesInRow: boolean): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async ({ file, ...a }): Promise<Attachment> => {
      // By message as well: generated pictures are numbered from zero in each.
      const ref = `${conversationId}/${messageId}/${a.id}`;
      const put = (to: string, bytes: Blob) => store.put(to, conversationId, a.mime, bytes);
      const lighter = ({ dataUrl, ...rest }: Attachment): Attachment => (picturesInRow || !dataUrl || dataUrl.length < OFFLOAD_MIN_CHARS ? { ...rest, ...(dataUrl ? { dataUrl } : {}) } : rest);
      try {
        if (a.fileRef?.startsWith(`${conversationId}/`)) return lighter(a);
        if (a.fileRef) {
          // Copied from another chat, which may be deleted before this one is.
          for (const part of ["", SMALLER]) {
            const bytes = await store.get(a.fileRef + part);
            if (bytes) await put(ref + part, bytes);
          }
          return lighter({ ...a, fileRef: ref });
        }
        const picture = !picturesInRow && a.kind === "image" && inTheWay(a) ? dataUrlToBlob(a.dataUrl!) : null;
        if (!file && !picture) return a;
        if (file) await put(ref, file);
        if (picture) await put(file ? ref + SMALLER : ref, picture);
        return lighter({ ...a, fileRef: ref });
      } catch {
        return a;
      }
    }),
  );
}

/** The pictures read back. One that is gone leaves its name. */
async function hydrate(store: AttachmentFileStore, attachments: Attachment[]): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async (a) => {
      if (a.kind !== "image" || !a.fileRef || a.dataUrl) return a;
      try {
        const blob = (await store.get(a.fileRef + SMALLER)) ?? (await store.get(a.fileRef));
        return blob ? { ...a, dataUrl: await blobToDataUrl(blob, a.mime) } : a;
      } catch {
        return a;
      }
    }),
  );
}

export interface ListOptions {
  /** Read pictures back into `dataUrl`. Off for search, which needs only text. */
  withFiles?: boolean;
}

/**
 * The chat's storage, with attached files beside it.
 *
 * Rows from before still have their pictures inside. They are moved out in the
 * background the first time they are read, one row at a time.
 */
export function withAttachmentFiles(base: ChatRepo, store: AttachmentFileStore): ChatRepo {
  const migrating = new Set<string>();
  const putAway = (conversationId: string, messageId: string, attachments: Attachment[]) => offload(store, conversationId, messageId, attachments, base.remote);

  const migrate = (conversationId: string, rows: ChatMessage[]) => {
    if (base.remote) return;
    for (const m of rows) {
      if (!m.attachments?.some((a) => a.kind === "image" && inTheWay(a)) || migrating.has(m.id)) continue;
      migrating.add(m.id);
      void putAway(conversationId, m.id, m.attachments)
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

  const light = async <T extends Pick<Partial<ChatMessage>, "attachments">>(conversationId: string, id: string, row: T): Promise<T> =>
    row.attachments?.length ? { ...row, attachments: await putAway(conversationId, id, row.attachments) } : row;

  return {
    remote: base.remote,
    listConversations: () => base.listConversations(),
    createConversation: (input) => base.createConversation(input),
    updateConversation: (id, patch) => base.updateConversation(id, patch),

    async deleteConversation(id) {
      await base.deleteConversation(id);
      // After the rows: a failure here leaves unreachable bytes, never a
      // conversation whose files are gone.
      await store.deleteConversation(id).catch(() => {});
    },

    async listMessages(conversationId, opts?: ListOptions) {
      const rows = await base.listMessages(conversationId);
      migrate(conversationId, rows);
      if (opts?.withFiles === false) return rows;
      return Promise.all(
        rows.map(async (m) =>
          m.attachments?.some((a) => a.kind === "image" && a.fileRef && !a.dataUrl)
            ? { ...m, attachments: await hydrate(store, m.attachments) }
            : m,
        ),
      );
    },

    addMessage: async (conversationId, msg) => base.addMessage(conversationId, await light(conversationId, msg.id, msg)),
    updateMessage: async (conversationId, id, patch) => base.updateMessage(conversationId, id, await light(conversationId, id, patch)),
    updateMessages: async (conversationId, patches) =>
      base.updateMessages(conversationId, await Promise.all(patches.map(async ({ id, patch }) => ({ id, patch: await light(conversationId, id, patch) })))),
  };
}
