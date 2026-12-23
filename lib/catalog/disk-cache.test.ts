import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { diskCachePath, readDiskRecord, writeDiskRecord } from "./disk-cache";
import type { CatalogSnapshotRecord } from "./snapshot";

const record = (over: Partial<CatalogSnapshotRecord> = {}) =>
  ({
    version: "abc",
    syncedAt: "2026-12-23T00:00:00.000Z",
    origin: "synced",
    models: [{ id: "glm-5-4" }],
    ...over,
  }) as unknown as CatalogSnapshotRecord;

let file = "";
beforeEach(async () => {
  file = diskCachePath(await mkdtemp(path.join(tmpdir(), "atlas-cache-test-")));
});

describe("the catalog kept on disk", () => {
  it("gives a new process the last sync", async () => {
    await writeDiskRecord(record(), file);
    expect((await readDiskRecord(file))?.models[0].id).toBe("glm-5-4");
  });

  it("leaves no part files behind", async () => {
    await writeDiskRecord(record(), file);
    await writeDiskRecord(record({ version: "def" }), file);
    expect(await readdir(path.dirname(file))).toEqual([path.basename(file)]);
    expect((await readDiskRecord(file))?.version).toBe("def");
  });

  it("is nothing when there is no file, or not a catalog in it", async () => {
    expect(await readDiskRecord(file)).toBeNull();
    for (const text of ["", "{", "null", "[]", JSON.stringify(record({ models: [] })), JSON.stringify(record({ syncedAt: "soon" }))]) {
      await writeFile(file, text);
      expect(await readDiskRecord(file)).toBeNull();
    }
  });

  it("does not fail a sync when the folder cannot be written", async () => {
    await expect(writeDiskRecord(record(), path.join(file, "nowhere", "x.json"))).resolves.toBeUndefined();
  });
});
