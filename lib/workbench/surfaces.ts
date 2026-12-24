"use client";

import * as React from "react";
import type { Carry } from "@/lib/chat/carry";

/**
 * How the menu, the search and the shortcuts reach Chat and Code.
 *
 * They are on every page and may import neither. The one that is on screen says
 * here how to open something in it without a round trip; for the other an
 * address does, and what was asked of it waits here until it is there.
 */
export type SurfaceId = "chat" | "code";

export interface SurfaceApi {
  /** An empty message box, or one with what is carried there. With `text`, that is sent at once. */
  startNew: (text?: string, carry?: Carry) => void;
  open: (id: string) => void;
  projects: () => void;
}

const shown: Partial<Record<SurfaceId, SurfaceApi>> = {};
type Wish = { do: "new"; text?: string; carry?: Carry } | { do: "projects" };
const wishes: Partial<Record<SurfaceId, Wish>> = {};

const grant = (api: SurfaceApi, wish: Wish) => (wish.do === "new" ? api.startNew(wish.text, wish.carry) : api.projects());

export const surfaceApi = (id: SurfaceId): SurfaceApi | undefined => shown[id];

/** Done now if it is on screen. Otherwise when it next is, and the caller goes there. */
export function askSurface(id: SurfaceId, wish: Wish): boolean {
  const api = shown[id];
  if (api) grant(api, wish);
  else wishes[id] = wish;
  return !!api;
}

const LEFT = "atlas.asked";
/** Longer ago than this, and somebody opened the page for something else. */
const FRESH_MS = 120_000;

/**
 * A question from a page outside the frame, such as the home page. Going to
 * Chat from there loads a new document, where nothing of this one is left, so
 * the question waits in the browser.
 */
export function leaveQuestion(id: SurfaceId, text: string): void {
  try {
    localStorage.setItem(LEFT, JSON.stringify({ id, text, at: Date.now() }));
  } catch {
    // Chat opens all the same, with an empty box.
  }
}

function takeQuestion(id: SurfaceId): Wish | undefined {
  try {
    const left = JSON.parse(localStorage.getItem(LEFT) ?? "null") as { id: SurfaceId; text: string; at: number } | null;
    if (left?.id !== id) return;
    localStorage.removeItem(LEFT);
    if (Date.now() - left.at < FRESH_MS && left.text) return { do: "new", text: left.text };
  } catch {
    return;
  }
}

/** For the one component that is Chat, and the one that is Code. */
export function useSurfaceApi(id: SurfaceId, api: SurfaceApi): void {
  const now = React.useRef(api);
  now.current = api;
  React.useEffect(() => {
    const mine: SurfaceApi = {
      startNew: (t, carry) => now.current.startNew(t, carry),
      open: (x) => now.current.open(x),
      projects: () => now.current.projects(),
    };
    shown[id] = mine;
    const wish = wishes[id] ?? takeQuestion(id);
    delete wishes[id];
    if (wish) grant(mine, wish);
    return () => {
      if (shown[id] === mine) delete shown[id];
    };
  }, [id]);
}
