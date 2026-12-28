/**
 * After a round in which not one source answered.
 *
 * Such a round says nothing about the models or the news, only that this server
 * could not ask. Put away as fresh it hid that for a whole day. It is thrown
 * away instead, and the next one waits a little, so that a server with no way
 * out does not try again with every visitor.
 */
const PAUSE_MS = 5 * 60_000;
const KEY = Symbol.for("atlas.syncPause");

type Host = typeof globalThis & { [KEY]?: Map<string, number> };
/** On `globalThis`: Next gives pages and requests a copy each of what is in a module. */
const failed = (): Map<string, number> => ((globalThis as Host)[KEY] ??= new Map());

export const pauseSync = (name: string, now = Date.now()): void => void failed().set(name, now);
export const syncPauseLeft = (name: string, now = Date.now()): number => Math.max(0, (failed().get(name) ?? -PAUSE_MS) + PAUSE_MS - now);
export const endSyncPause = (name: string): void => void failed().delete(name);
/** `not_modified` is an answer too. */
export const nobodyAnswered = (results: Iterable<{ status: string }>): boolean => {
  const all = [...results].filter((r) => r.status !== "skipped");
  return all.length > 0 && all.every((r) => r.status === "failed");
};
