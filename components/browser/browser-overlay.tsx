"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Compass, X } from "lucide-react";
import { AtlasBrowser } from "./atlas-browser";
import type { BrowserPage } from "@/lib/browser/address";

const HOME: BrowserPage = { kind: "search", query: "" };

/**
 * The Atlas browser on its own, over the whole window, opened from the chat
 * header. Esc closes it unless the page is presenting full screen, where the
 * browser spends that Esc on leaving full screen first.
 */
export function BrowserOverlay({ onClose, start = HOME }: { onClose: () => void; start?: BrowserPage }) {
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      // Esc in the address bar resets what was typed; it is not a close.
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atlas browser"
      className="fixed inset-0 z-[80] flex flex-col bg-background"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-sm">
        <Compass className="size-4 text-action" aria-hidden />
        <span className="font-medium">Browser</span>
        <button
          onClick={onClose}
          className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
        >
          <X className="size-3.5" /> Close
          <kbd className="ml-1 hidden rounded border border-border px-1 font-mono text-2xs sm:inline">Esc</kbd>
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {origin && <AtlasBrowser project={null} start={start} origin={origin} head="" />}
      </div>
    </div>,
    document.body,
  );
}
