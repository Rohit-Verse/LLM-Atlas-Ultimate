"use client";

import { create } from "zustand";

/**
 * Where the page stands that Atlas uses, and what it is doing with it.
 *
 * A page nobody draws stands still: its animations stop at their first
 * picture, and what appears on scrolling never does. That was measured. So the
 * frame is always inside the window, unseen, and where a pane wants to show
 * it, it is laid over that pane. It is never moved in the document, because
 * that would load it again and lose what was typed into it.
 */

export type ScreenKind = "computer" | "tablet" | "phone";

export const SCREENS: Record<ScreenKind, { width: number; height: number }> = {
  computer: { width: 1280, height: 800 },
  tablet: { width: 768, height: 1024 },
  phone: { width: 390, height: 844 },
};

export interface AtWork {
  /** What stands in the address bar. */
  address: string;
  screen: ScreenKind;
  /** What it did last, in words: "Pressed the button Add". */
  step: string;
}

/** By whom: the id of a chat, or `code:` and that of a project. */
export const useAtWork = create<Record<string, AtWork | undefined>>()(() => ({}));

export interface Stage {
  /** A new frame, in place of the one before. */
  frame: (screen: ScreenKind) => HTMLIFrameElement;
  say: (patch: Partial<AtWork>) => void;
  close: () => void;
}

const stages = new Map<string, HTMLElement>();
const spots = new Map<string, HTMLElement>();

const UNSEEN = "position:fixed;left:0;top:0;opacity:0;pointer-events:none;overflow:hidden;z-index:-1;";

function lay(owner: string): void {
  const el = stages.get(owner);
  const frame = el?.firstElementChild as HTMLIFrameElement | null;
  if (!el || !frame) return;
  const screen = SCREENS[(frame.dataset.screen as ScreenKind) ?? "computer"];
  const spot = spots.get(owner);
  const r = spot?.isConnected && spot.checkVisibility?.({ visibilityProperty: true }) !== false ? spot.getBoundingClientRect() : null;
  if (!r || r.width < 20 || r.height < 20) {
    el.style.cssText = `${UNSEEN}width:${screen.width}px;height:${screen.height}px`;
    frame.style.transform = "";
    return;
  }
  // As large as it fits, and in the middle.
  const scale = Math.min(1, r.width / screen.width, screen.width < 1000 ? r.height / screen.height : Infinity);
  const w = Math.min(r.width, screen.width * scale);
  el.style.cssText = `position:fixed;left:${r.left + (r.width - w) / 2}px;top:${r.top}px;width:${w}px;height:${Math.min(r.height, screen.height * scale)}px;pointer-events:none;overflow:hidden;z-index:15;background:#fff`;
  frame.style.transform = scale < 1 ? `scale(${scale})` : "";
}

export function openStage(owner: string): Stage {
  stages.get(owner)?.remove();
  const el = document.createElement("div");
  el.setAttribute("data-atlas-stage", "");
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  stages.set(owner, el);
  document.body.append(el);
  return {
    frame(screen) {
      const f = document.createElement("iframe");
      f.dataset.screen = screen;
      f.title = "The page Atlas is using";
      f.tabIndex = -1;
      f.style.cssText = `display:block;border:0;background:#fff;transform-origin:0 0;width:${SCREENS[screen].width}px;height:${SCREENS[screen].height}px`;
      el.replaceChildren(f);
      lay(owner);
      return f;
    },
    say(patch) {
      if (stages.get(owner) !== el) return;
      useAtWork.setState((s) => ({ [owner]: { address: "", screen: "computer", step: "", ...s[owner], ...patch } }));
    },
    close() {
      el.remove();
      if (stages.get(owner) !== el) return;
      stages.delete(owner);
      useAtWork.setState({ [owner]: undefined });
    },
  };
}

/** Lay the page Atlas is using over this place, for as long as it is there. Returns what ends that. */
export function showStageIn(owner: string, spot: HTMLElement): () => void {
  spots.set(owner, spot);
  let on = true;
  // Panes are dragged, resized and covered. Asking every picture where it is costs next to nothing.
  const follow = () => {
    if (!on) return;
    lay(owner);
    requestAnimationFrame(follow);
  };
  follow();
  return () => {
    on = false;
    if (spots.get(owner) === spot) spots.delete(owner);
    lay(owner);
  };
}
