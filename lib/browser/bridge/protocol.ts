/**
 * What Atlas and a page it looks after say to each other.
 *
 * A page runs in a frame Atlas cannot reach into, so everything goes by
 * message. Atlas asks (`look`, `act`, `eval`, `pick`), the page answers, and
 * without being asked it tells what it logs and what the person points at.
 *
 * Whatever comes from the page was written by a model or by a stranger. It is
 * read field by field, cut to length, and never taken for an instruction.
 */

export const PAGE_PROTOCOL = "atlas-page";

/**
 * A server's page that has not said a word by then is asked for again, each
 * time after twice as long: the first request to a new address is often lost,
 * and a server that puts its first page together is only slow.
 */
export const SILENT_MS = 5_000;

export type PageOp = "look" | "act" | "eval" | "pick" | "faults";

export type ActionKind = "click" | "type" | "select" | "press" | "hover" | "scroll" | "drag" | "wait";

export interface PageAction {
  action: ActionKind;
  /** A mark from the last look ("e3"), what the thing is called, or a selector. */
  target?: string;
  /** What to type, choose or press; "down" or "up" to scroll; milliseconds to wait. */
  text?: string;
  /** The person allowed it, on a site where they have to. */
  sure?: boolean;
}

/** A page as text. */
export interface PageLook {
  title: string;
  /** Lines, one thing each. What can be used carries its mark in square brackets. */
  lines: string[];
  /** What is wrong with how it looks. */
  faults: string[];
  width: number;
  height: number;
  /** How long the page is, and how far down it is scrolled. */
  full: number;
  at: number;
}

export interface ActReport {
  ok: boolean;
  /** What was done, or why it could not be. */
  said: string;
  /** What is different now: lines gone ("- ") and lines new ("+ "). */
  changed: string[];
  /** Everything else that came of it, in words. */
  also: string[];
  /** It was not done, because on this site only the person can allow it. What it would be, in words. */
  asks?: string;
}

export type LogKind = "log" | "info" | "warn" | "error" | "net" | "ask";

export interface LogLine {
  kind: LogKind;
  text: string;
}

/** Something the person pointed at. */
export interface PickedThing {
  /** What it is, in a few words: `button "Add"`. */
  name: string;
  selector: string;
  html: string;
  text: string;
  /** How it looks, as CSS. */
  style: string;
  width: number;
  height: number;
}

export type PageNews =
  | { kind: "ready" }
  | { kind: "loaded" }
  /** Where it is, on a server: it moves without Atlas. */
  | { kind: "at"; path: string; title: string }
  | { kind: "log"; line: LogLine }
  | { kind: "picked"; thing: PickedThing }
  | { kind: "unpicked" };

export interface PageAnswer {
  id: string;
  ok: boolean;
  value: unknown;
}

const LOGS = new Set<string>(["log", "info", "warn", "error", "net", "ask"]);

/** Text without control characters, and no longer than it may be. */
export function clean(raw: unknown, most: number): string {
  if (typeof raw !== "string") return "";
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, " ").trim();
  return text.length > most ? `${text.slice(0, most)}…` : text;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
const lines = (v: unknown, most: number, long = 400): string[] => (Array.isArray(v) ? v.slice(0, most).map((l) => clean(l, long)).filter(Boolean) : []);

function row(data: unknown): Record<string, unknown> | null {
  return data && typeof data === "object" && (data as { protocol?: unknown }).protocol === PAGE_PROTOCOL ? (data as Record<string, unknown>) : null;
}

/** An answer to something Atlas asked. */
export function readAnswer(data: unknown): PageAnswer | null {
  const d = row(data);
  return d && d.kind === "answer" && typeof d.id === "string" ? { id: d.id, ok: d.ok === true, value: d.value } : null;
}

/** Something the page tells by itself. */
export function readNews(data: unknown): PageNews | null {
  const d = row(data);
  if (!d) return null;
  if (d.kind === "ready" || d.kind === "loaded" || d.kind === "unpicked") return { kind: d.kind };
  if (d.kind === "at") {
    const path = clean(d.path, 2_000);
    return path.startsWith("/") ? { kind: "at", path, title: clean(d.title, 200) } : null;
  }
  if (d.kind === "log") {
    const text = clean(d.text, 600);
    return typeof d.level === "string" && LOGS.has(d.level) && text ? { kind: "log", line: { kind: d.level as LogKind, text } } : null;
  }
  if (d.kind === "picked") {
    const t = (d.thing ?? {}) as Record<string, unknown>;
    const name = clean(t.name, 160);
    if (!name) return null;
    return {
      kind: "picked",
      thing: { name, selector: clean(t.selector, 300), html: clean(t.html, 1_600), text: clean(t.text, 400), style: clean(t.style, 400), width: num(t.width), height: num(t.height) },
    };
  }
  return null;
}

export function readLook(value: unknown): PageLook | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return { title: clean(v.title, 200), lines: lines(v.lines, 1_200), faults: lines(v.faults, 12), width: num(v.width), height: num(v.height), full: num(v.full), at: num(v.at) };
}

export function readReport(value: unknown): ActReport | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return { ok: v.ok === true, said: clean(v.said, 600), changed: lines(v.changed, 60), also: lines(v.also, 12), ...(v.asks ? { asks: clean(v.asks, 160) } : {}) };
}
