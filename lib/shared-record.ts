import "server-only";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { unstable_cache } from "next/cache";

/**
 * What one server has gathered, for the others.
 *
 * A host such as Vercel runs many short-lived servers side by side, and a page
 * and the requests it makes can reach different ones. Without a database each
 * began with nothing: a page came with today's stories, asked for the rest of
 * them, and was told that there were none. Next's data cache is shared by all
 * of them and needs no setting up.
 *
 * That cache only ever fills an empty place, so each period of time has a place
 * of its own, and the newest of the last few is what is read. Losing it means
 * gathering once more, nothing worse.
 */

const pack = promisify(gzip);
const unpack = promisify(gunzip);
const HOUR = 3_600_000;
const KEEP_SECONDS = 8 * 24 * 3_600;
/** While there is nothing at all, and while there is something that has grown old. */
const LOOK_AGAIN_MS = { nothing: 3_000, old: 60_000 };

interface Dated {
  syncedAt: string;
}

/** What is being put away. The cache asks for it by calling back. */
const giving = new Map<string, string>();

async function give(place: string): Promise<string> {
  const body = giving.get(place);
  // Not kept by the cache, so the place stays empty for who has something.
  if (!body) throw new Error("nothing there yet");
  return body;
}

// The cache takes a function's source text as part of its name, and that differs
// from one compiled page to the next. A bound function has the same everywhere.
const at = (place: string) => unstable_cache(give.bind(null, place), ["atlas-shared", place], { revalidate: KEEP_SECONDS })();

export interface SharedRecord<T> {
  /** The newest there is, or null. Looks only now and then: ask as often as you like. */
  read: (mine: T | null) => Promise<T | null>;
  write: (record: T) => Promise<void>;
}

/** `name` changes with the shape of the record. `everyHours`: how often there is a new one. */
export function sharedRecord<T extends Dated>(name: string, everyHours: () => number): SharedRecord<T> {
  const places = (time: number, back = 0): string[] => {
    const step = Math.max(0.25, everyHours() / 2) * HOUR;
    const row = (label: string, size: number, n: number) => Array.from({ length: n }, (_, i) => `${name}:${label}:${size}:${Math.floor(time / size) - i}`);
    return [...row("step", step, back ? 6 : 1), ...row("day", 24 * HOUR, back ? 3 : 1)];
  };
  let looked = 0;
  /** A look that is still under way. Who asks meanwhile waits for it: a page asks several times at once. */
  let looking: Promise<T | null> | null = null;

  async function look(now: number): Promise<T | null> {
    const found = await Promise.all(places(now, 1).map((p) => at(p).catch(() => null)));
    let best: T | null = null;
    for (const body of new Set(found)) {
      if (!body) continue;
      try {
        const record = JSON.parse((await unpack(Buffer.from(body, "base64"))).toString("utf8")) as T;
        if (Number.isFinite(Date.parse(record.syncedAt)) && (!best || record.syncedAt > best.syncedAt)) best = record;
      } catch {
        /* half written or of another shape: as if it were not there */
      }
    }
    return best;
  }

  return {
    async read(mine) {
      const now = Date.now();
      if (!looking) {
        if (now - looked < (mine ? LOOK_AGAIN_MS.old : LOOK_AGAIN_MS.nothing)) return mine;
        looked = now;
        looking = look(now).finally(() => {
          looking = null;
        });
      }
      const found = await looking;
      return found && (!mine || found.syncedAt > mine.syncedAt) ? found : mine;
    },
    async write(record) {
      const body = (await pack(JSON.stringify(record))).toString("base64");
      await Promise.all(
        places(Date.now()).map(async (p) => {
          giving.set(p, body);
          await at(p).catch(() => {});
          giving.delete(p);
        }),
      );
    },
  };
}
