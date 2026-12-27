"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { lineOf, runnerInfo, type RunnerCreds, type RunnerInfo } from "./runner";

/**
 * The person's own computer, as far as Atlas may use it: which helper this tab
 * is connected to, whether pages are opened in a Chrome window there, and which
 * sites that window may be used on.
 *
 * All of it is this tab's and ends with it.
 */

interface ComputerState {
  creds: RunnerCreds | null;
  info: RunnerInfo | null;
  /** Pages open in the Chrome window, where the person can sign in, and not beside the conversation. */
  useChrome: boolean;
  /** Sites the person has said yes to. */
  sites: string[];
  connect: (creds: RunnerCreds) => Promise<RunnerInfo>;
  /** Ends what this tab started there. */
  disconnect: () => void;
  setUseChrome: (on: boolean) => void;
  allowSite: (site: string) => void;
}

const NONE = { creds: null, info: null, useChrome: false, sites: [] };

export const useComputer = create<ComputerState>()(
  persist(
    (set, get) => ({
      ...NONE,
      async connect(creds) {
        const info = await runnerInfo(creds);
        const same = get().creds?.token === creds.token;
        set({ creds, info, ...(same ? {} : { sites: [] }), useChrome: get().useChrome && !!info.chrome });
        return info;
      },
      disconnect() {
        const { creds } = get();
        if (creds) lineOf(creds).close();
        set(NONE);
      },
      setUseChrome: (on) => set({ useChrome: on && !!get().info?.chrome }),
      allowSite: (site) => set((s) => (s.sites.includes(site) ? s : { sites: [...s.sites, site] })),
    }),
    { name: "atlas-computer", storage: createJSONStorage(() => sessionStorage), partialize: ({ creds, info, useChrome, sites }) => ({ creds, info, useChrome, sites }) },
  ),
);

/** Pages open in Chrome from now on. */
export const chromeIsOn = (): boolean => {
  const { creds, info, useChrome } = useComputer.getState();
  return !!creds && !!info?.chrome && useChrome;
};

/** The host a permission is given for. Null on this computer, where the pages are the person's own. */
export function siteOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i.test(u.hostname)) return null;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** A yes for a site holds for what is under it, never for what is above or beside it. */
export const covers = (allowed: readonly string[], site: string): boolean => allowed.some((a) => site === a || site.endsWith(`.${a}`));

/** The person speaks of something that is on the web, and not of what is being made. */
export const wantsTheWeb = (text: string): boolean =>
  /https?:\/\/|\b[\w-]+\.(com|org|net|io|dev|app|in|co|ai|gov|edu)\b|\blocalhost\b|\bchrome\b|\bin (the|my|a) browser\b|\b(log(ged)? ?in|sign(ed)? ?in|visit|go to|gmail|github|linkedin|youtube)\b|\bmy (account|inbox|calendar)\b|\bopen (the |my )?[\w ]{0,30}\b(web ?site|site)\b/i.test(text);
