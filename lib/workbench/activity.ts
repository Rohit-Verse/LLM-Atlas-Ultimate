/**
 * What is at work anywhere in Atlas, for the menu that is on every page.
 *
 * Chat, Code, Compare and the pages that run something each tell this file what they are doing; the menu
 * reads only this. It imports nothing: reading their stores instead would put
 * the chat engine, the code engine and the model catalog into the script of
 * every page.
 *
 * Held on `globalThis`, because the two sides reach it across separately loaded
 * scripts, and a plain variable could then exist twice.
 */

export interface Activity {
  id: string;
  title: string;
  /** What it is doing right now, or what it waits for. */
  note: string;
  href: string;
  /** It cannot go on without an answer from the person. */
  waiting?: boolean;
}

/** Something that happened where nobody was looking. */
export interface Notice {
  text: string;
  href: string;
  tone?: "success" | "error";
}

export type ActivitySource = "chat" | "code" | "compare" | "flow" | "bench" | "playground";
const ORDER: ActivitySource[] = ["chat", "code", "compare", "flow", "bench", "playground"];

interface State {
  by: Partial<Record<ActivitySource, Activity[]>>;
  /** All of them, those that wait for an answer first. The same array until something changes. */
  all: Activity[];
  readers: Set<() => void>;
  heard: Set<(n: Notice) => void>;
}

const KEY = Symbol.for("atlas.workbench.activity");
const NONE: Activity[] = [];

const state = (): State => ((globalThis as { [KEY]?: State })[KEY] ??= { by: {}, all: NONE, readers: new Set(), heard: new Set() });

const same = (a: Activity[], b: Activity[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i].id && x.title === b[i].title && x.note === b[i].note && x.href === b[i].href && !!x.waiting === !!b[i].waiting);

/** Everything `source` is doing, in place of what it said before. */
export function publishActivity(source: ActivitySource, items: Activity[]): void {
  const s = state();
  // It is called on every bit of an answer that arrives; most change nothing here.
  if (same(s.by[source] ?? NONE, items)) return;
  s.by[source] = items;
  const all = ORDER.flatMap((x) => s.by[x] ?? NONE);
  s.all = all.length ? [...all.filter((a) => a.waiting), ...all.filter((a) => !a.waiting)] : NONE;
  for (const fn of s.readers) fn();
}

export const getActivity = (): Activity[] => state().all;
/** Nothing runs on the server. */
export const getActivityServer = (): Activity[] => NONE;

export function subscribeActivity(fn: () => void): () => void {
  const { readers } = state();
  readers.add(fn);
  return () => void readers.delete(fn);
}

export function notify(notice: Notice): void {
  for (const fn of state().heard) fn(notice);
}

export function onNotice(fn: (n: Notice) => void): () => void {
  const { heard } = state();
  heard.add(fn);
  return () => void heard.delete(fn);
}
