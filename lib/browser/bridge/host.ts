"use client";

import { PAGE_PROTOCOL, readAnswer, readLook, readNews, readReport, type ActReport, type PageAction, type PageLook, type PageNews, type PageOp } from "./protocol";

/**
 * Atlas's end of the line to one page.
 *
 * Bound to one frame's window: nobody else is heard, whatever they send. A
 * page that is sent somewhere else while a question is open never answers it,
 * so a new page's hello settles whatever the old one still owed.
 */

/** The page was replaced by another one before it could answer. */
export class PageGone extends Error {
  constructor() {
    super("The page went somewhere else.");
  }
}

export interface PageLine {
  look: () => Promise<PageLook>;
  act: (a: PageAction) => Promise<ActReport>;
  /** Run code in the page, and get what it came to as text. */
  run: (code: string) => Promise<string>;
  /** Let the person point at something. The answer comes as news. */
  pick: (on: boolean) => void;
  close: () => void;
}

const PATIENCE: Record<PageOp, number> = { look: 6_000, faults: 6_000, act: 14_000, eval: 12_000, pick: 3_000 };

export function lineTo(frame: HTMLIFrameElement, onNews?: (n: PageNews) => void): PageLine {
  const open = new Map<string, { ok: (v: unknown) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let count = 0;

  const settle = (id: string) => {
    const o = open.get(id);
    if (o) clearTimeout(o.timer);
    open.delete(id);
    return o;
  };
  const drop = (why: Error) => {
    for (const id of [...open.keys()]) settle(id)?.no(why);
  };

  const hear = (e: MessageEvent) => {
    if (!e.source || e.source !== frame.contentWindow) return;
    const answer = readAnswer(e.data);
    if (answer) {
      const o = settle(answer.id);
      if (answer.ok) o?.ok(answer.value);
      else o?.no(new Error(typeof answer.value === "string" ? answer.value.slice(0, 1_500) : "The page could not do that."));
      return;
    }
    const news = readNews(e.data);
    if (!news) return;
    if (news.kind === "ready") drop(new PageGone());
    onNews?.(news);
  };
  window.addEventListener("message", hear);

  const ask = (op: PageOp, args?: unknown) =>
    new Promise<unknown>((ok, no) => {
      const id = `${++count}`;
      const timer = setTimeout(() => settle(id)?.no(new Error("The page does not answer. Something in it may be running without end.")), PATIENCE[op]);
      open.set(id, { ok, no, timer });
      // The frame has no address of its own, so none can be named. What is sent is only of use to the page itself.
      frame.contentWindow?.postMessage({ protocol: PAGE_PROTOCOL, id, op, args }, "*");
    });
  const unreadable = () => new Error("The page gave an answer that cannot be read.");

  return {
    async look() {
      const seen = readLook(await ask("look"));
      if (!seen) throw unreadable();
      return seen;
    },
    async act(a) {
      const r = readReport(await ask("act", a));
      if (!r) throw unreadable();
      return r;
    },
    async run(code) {
      const v = await ask("eval", { code });
      return typeof v === "string" ? v.slice(0, 4_100) : String(v);
    },
    pick: (on) => void ask("pick", { on }).catch(() => {}),
    close() {
      window.removeEventListener("message", hear);
      drop(new PageGone());
    },
  };
}
