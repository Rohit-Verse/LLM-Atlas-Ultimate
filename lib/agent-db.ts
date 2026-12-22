/**
 * `atlas-agent`: the IndexedDB database for data the agent platform adds.
 *
 * Separate from `atlas-chat` on purpose. That database is pinned at version 12:
 * a tab still running older code that meets a newer version cannot open it,
 * falls back to localStorage, and shows the user an empty history. New stores
 * go here instead, where a version bump strands nothing.
 *
 * Stores:
 *  - `attachments`: the bytes of files attached to messages, keyed by a
 *    reference the message row keeps instead of the bytes themselves.
 */

export const AGENT_DB = "atlas-agent";
export const AGENT_DB_VERSION = 1;
export const ATTACHMENTS = "attachments";
export const BY_CONVERSATION = "by_conversation";

let opening: Promise<IDBDatabase> | null = null;

export function openAgentDb(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(AGENT_DB, AGENT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ATTACHMENTS)) {
        const s = db.createObjectStore(ATTACHMENTS, { keyPath: "ref" });
        s.createIndex(BY_CONVERSATION, "conversationId", { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading later must not be blocked by this one.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

/** For tests: forget the cached connection. */
export function resetAgentDb(): void {
  opening = null;
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}
