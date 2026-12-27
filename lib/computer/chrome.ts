"use client";

import { PageGone, type PageLine } from "@/lib/browser/bridge/host";
import { PAGE_PROTOCOL, readLook, readNews, readReport, type PageNews } from "@/lib/browser/bridge/protocol";
import { chromeScript } from "@/lib/browser/bridge/script";
import { SCREENS, type ScreenKind } from "@/lib/browser/stage";
import { callRunner, lineOf, RunnerError } from "./runner";
import { chromeIsOn, covers, siteOf, useComputer } from "./store";
import type { SiteAsk } from "./words";

/**
 * The Chrome window on the person's computer, as the browser Atlas uses sees
 * it: a line to a page like any other, and a place to send it.
 *
 * What only the person may decide is asked here, in every mode and every time
 * it is needed: whether a site may be used at all, and on it whatever sends,
 * buys, publishes or deletes, or runs code.
 */

export interface ChromeLine extends PageLine {
  /** Where it is, as of the last thing it said. */
  url: () => string;
}

export interface RealChrome {
  /** Where it was left. Empty when it is not open. */
  at: () => string;
  go: (url: string, screen: ScreenKind) => Promise<void>;
  line: (onNews: (n: PageNews) => void) => ChromeLine;
  /** Pages of the project, under an address they can be opened at. */
  serve: (files: Record<string, string>) => Promise<string>;
  /** Whether the page at this address may be used. Null when it may, or why not. */
  mayUse: (url: string) => Promise<string | null>;
  /** One thing on a site that is not the person's own. */
  mayDo: (ask: SiteAsk) => Promise<boolean>;
  leave: () => void;
}

/** One window, one hand: whoever uses it, until they are done. */
let holder: object | null = null;
let last = "";

/** Something of the web is open there, which a next message may be about. */
export const webInChrome = (): boolean => chromeIsOn() && !!last && siteOf(last) !== null;

/** Null while pages open beside the conversation. Asked again at every use, so the switch works at once. */
export function realChrome(owner: string, permit: ((ask: SiteAsk) => Promise<boolean>) | undefined, folder = false): () => RealChrome | null {
  const me = {};
  const ask = <T>(op: string, more: object = {}): Promise<T> => {
    const { creds } = useComputer.getState();
    if (!creds) throw new RunnerError("Atlas is not connected to this computer.", 0);
    return callRunner<T>(creds, "/v1/chrome", { op, ...more });
  };
  const take = () => {
    if (holder && holder !== me) throw new Error("Another task is using the Chrome window. Wait until it is done, or tell the person.");
    holder = me;
  };

  const door: RealChrome = {
    at: () => last,
    async go(url, screen) {
      take();
      const { creds } = useComputer.getState();
      if (creds) await lineOf(creds).ready();
      const { width, height } = SCREENS[screen];
      const got = await ask<{ url: string }>("open", { url, script: chromeScript(), ...(screen === "computer" ? {} : { size: { width, height, mobile: true } }) });
      last = got.url || url;
    },
    line(onNews) {
      const { creds } = useComputer.getState();
      const off = creds
        ? lineOf(creds).onPage((raw) => {
            if ((raw as { kind?: string } | null)?.kind === "closed") {
              last = "";
              return;
            }
            const n = readNews({ ...(raw as object), protocol: PAGE_PROTOCOL });
            if (n) onNews(n);
          })
        : () => {};
      const say = async <T>(op: string, more: object, read: (v: unknown) => T | null): Promise<T> => {
        take();
        const r = await ask<{ value: unknown; url: string; gone?: boolean }>(op, more);
        last = r.url || last;
        if (r.gone) throw new PageGone();
        const v = read(r.value);
        if (v === null) throw new Error("The page gave an answer that cannot be read.");
        return v;
      };
      return {
        url: () => last,
        look: () => say("look", { patience: 8_000 }, readLook),
        act: (a) => say("act", { args: a, patience: 20_000 }, readReport),
        run: (code) => say("run", { code, patience: 12_000 }, (v) => String(v).slice(0, 4_100)),
        pick: () => {},
        close: off,
      };
    },
    async serve(files) {
      const { creds } = useComputer.getState();
      const shown = Object.fromEntries(Object.entries(files).filter(([p]) => !p.split("/").some((x) => x.startsWith("."))));
      return (await callRunner<{ url: string }>(creds!, "/v1/site", { id: owner, files: shown, folder })).url;
    },
    async mayUse(url) {
      const site = siteOf(url);
      if (!site || covers(useComputer.getState().sites, site)) return null;
      if (await permit?.({ kind: "site", site })) {
        useComputer.getState().allowSite(site);
        return null;
      }
      return `The person did not allow Atlas to use ${site}. Do not try to reach it in another way. Go on without it, or say what you would need it for.`;
    },
    mayDo: async (a) => !!(await permit?.(a)),
    leave() {
      if (holder === me) holder = null;
    },
  };
  return () => (chromeIsOn() ? door : null);
}
