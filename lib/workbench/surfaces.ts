"use client";

import * as React from "react";

/**
 * How the menu, the search and the shortcuts reach Chat and Code.
 *
 * They are on every page and may import neither. The one that is on screen says
 * here how to open something in it without a round trip; for the other an
 * address does, and what was asked of it waits here until it is there.
 */
export type SurfaceId = "chat" | "code";

export interface SurfaceApi {
  /** An empty message box. With `text`, that is sent at once. */
  startNew: (text?: string) => void;
  open: (id: string) => void;
  projects: () => void;
}

const shown: Partial<Record<SurfaceId, SurfaceApi>> = {};
type Wish = { do: "new"; text?: string } | { do: "projects" };
const wishes: Partial<Record<SurfaceId, Wish>> = {};

const grant = (api: SurfaceApi, wish: Wish) => (wish.do === "new" ? api.startNew(wish.text) : api.projects());

export const surfaceApi = (id: SurfaceId): SurfaceApi | undefined => shown[id];

/** Done now if it is on screen. Otherwise when it next is, and the caller goes there. */
export function askSurface(id: SurfaceId, wish: Wish): boolean {
  const api = shown[id];
  if (api) grant(api, wish);
  else wishes[id] = wish;
  return !!api;
}

/** For the one component that is Chat, and the one that is Code. */
export function useSurfaceApi(id: SurfaceId, api: SurfaceApi): void {
  const now = React.useRef(api);
  now.current = api;
  React.useEffect(() => {
    const mine: SurfaceApi = {
      startNew: (t) => now.current.startNew(t),
      open: (x) => now.current.open(x),
      projects: () => now.current.projects(),
    };
    shown[id] = mine;
    const wish = wishes[id];
    delete wishes[id];
    if (wish) grant(mine, wish);
    return () => {
      if (shown[id] === mine) delete shown[id];
    };
  }, [id]);
}
