"use client";

/**
 * What waits in a message box beside its text: files, and what was pointed at.
 *
 * Kept like the text (`use-draft.ts`), per conversation and for this tab, until
 * it is sent. In the browser's database, because a file does not fit where the
 * text is kept.
 */

import * as React from "react";
import { ABOUT, complete, openAgentDb, request, UNSENT } from "@/lib/agent-db";

interface Row {
  key: string;
  /** The box, whichever tab it is in. */
  about: string;
  at: number;
  items: unknown[];
}

/** A tab that was closed never comes back for them. */
const FORGOTTEN_AFTER = 7 * 24 * 3_600_000;
const TAB = "atlas-tab";

const NOTHING: never[] = [];
const boxes = new Map<string, readonly unknown[]>();
/** Being read. What is put in the box meanwhile comes after it, and emptying the box ends it. */
const reading = new Map<string, { wanted: boolean }>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
let line: Promise<unknown> = Promise.resolve();

function tab(): string {
  try {
    const known = sessionStorage.getItem(TAB);
    if (known) return known;
    const id = crypto.randomUUID();
    sessionStorage.setItem(TAB, id);
    return id;
  } catch {
    return "";
  }
}

const inDb = <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T>): Promise<T | undefined> => {
  const done = line.then(async () => {
    const tx = (await openAgentDb()).transaction(UNSENT, mode);
    return work(tx.objectStore(UNSENT), tx);
  });
  // Without a database it is on screen, as long as the page is.
  const quiet = done.catch(() => undefined);
  line = quiet;
  return quiet;
};

function keep(box: string, items: readonly unknown[]) {
  const id = tab();
  if (!id || typeof indexedDB === "undefined") return;
  void inDb("readwrite", async (store, tx) => {
    const key = `${id}:${box}`;
    if (items.length) store.put({ key, about: box, at: Date.now(), items: [...items] } satisfies Row);
    else store.delete(key);
    await complete(tx);
  });
}

let swept = false;
async function read(box: string): Promise<unknown[]> {
  const id = tab();
  if (!id || typeof indexedDB === "undefined") return [];
  if (!swept) {
    swept = true;
    void inDb("readwrite", async (store, tx) => {
      const old = (await request<Row[]>(store.getAll())).filter((r) => Date.now() - r.at > FORGOTTEN_AFTER);
      for (const r of old) store.delete(r.key);
      await complete(tx);
    });
  }
  return (await inDb("readonly", (store) => request<Row | undefined>(store.get(`${id}:${box}`))))?.items ?? [];
}

/** `kept` is false where nothing may be left behind, as in a temporary chat. */
export function updateUnsent<T>(box: string, update: (items: T[]) => T[], kept = true): void {
  const before = (boxes.get(box) ?? NOTHING) as T[];
  const items = update(before);
  if (items === before) return;
  boxes.set(box, items);
  const under = reading.get(box);
  if (under && !items.length) under.wanted = false;
  // What was kept before goes in any case.
  if (kept || !items.length) keep(box, items);
  tell();
}

export function useUnsent<T>(box: string): T[] {
  React.useEffect(() => {
    if (boxes.has(box) || reading.has(box)) return;
    const mine = { wanted: true };
    reading.set(box, mine);
    void read(box).then((items) => {
      reading.delete(box);
      const since = boxes.get(box) ?? NOTHING;
      if (!mine.wanted) return;
      boxes.set(box, items.length ? [...items, ...since] : since);
      if (!items.length) return;
      if (since.length) keep(box, boxes.get(box)!);
      tell();
    });
  }, [box]);
  return React.useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (boxes.get(box) ?? NOTHING) as T[],
    () => NOTHING as T[],
  );
}

/** The same as state is used. */
export function useUnsentList<T>(box: string): [T[], (next: T[] | ((items: T[]) => T[])) => void] {
  const set = React.useCallback((next: T[] | ((items: T[]) => T[])) => updateUnsent<T>(box, (items) => (typeof next === "function" ? next(items) : next)), [box]);
  return [useUnsent<T>(box), set];
}

/** With the conversation it was for, in every tab. */
export async function forgetUnsent(box: string): Promise<void> {
  boxes.delete(box);
  reading.delete(box);
  if (typeof indexedDB === "undefined") return;
  await inDb("readwrite", async (store, tx) => {
    for (const k of await request(store.index(ABOUT).getAllKeys(box))) store.delete(k);
    await complete(tx);
  });
}

/** For tests: as after a reload. */
export async function reloadUnsent(): Promise<void> {
  await line;
  boxes.clear();
  reading.clear();
}
