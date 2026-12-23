import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CatalogSnapshotRecord } from "./snapshot";

/**
 * The last synced catalog, kept in the temp folder.
 *
 * Without a database a sync lived only in the process that ran it, so every
 * restart, and every new checkout of the project, opened on the bundled list
 * from June until its own first sync finished. The temp folder is shared by all
 * of them, so the next server starts where the last one left off.
 *
 * A cache and nothing more: it may be missing, old, unreadable or half written,
 * and each of those just means the bundled list, as before.
 */

/** Bump when `CatalogSnapshotRecord` changes shape. */
const FORMAT = 1;

export const diskCachePath = (dir: string = tmpdir()): string => path.join(dir, `llm-atlas-catalog-v${FORMAT}.json`);

/** On a shared machine the temp folder is too, so only a file we wrote is trusted. */
async function isOurs(file: string): Promise<boolean> {
  const s = await stat(file);
  const uid = process.getuid?.();
  return s.isFile() && (uid === undefined || s.uid === uid);
}

export async function readDiskRecord(file: string = diskCachePath()): Promise<CatalogSnapshotRecord | null> {
  try {
    if (!(await isOurs(file))) return null;
    const record = JSON.parse(await readFile(file, "utf8")) as CatalogSnapshotRecord;
    const usable = Array.isArray(record?.models) && record.models.length > 0 && !!record.version;
    return usable && Number.isFinite(Date.parse(record.syncedAt)) ? record : null;
  } catch {
    return null;
  }
}

/** Written beside and renamed over, so a reader never sees half a file. */
export async function writeDiskRecord(record: CatalogSnapshotRecord, file: string = diskCachePath()): Promise<void> {
  const part = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(part, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
    await rename(part, file);
  } catch {
    /* a read-only disk: the sync still lives in this process */
  }
}
