"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ResizeHandle } from "@/components/ui/resizable";
import { SHEET_MIN, SHEET_SNAPS, snapFraction } from "@/lib/panels";
import { useLayoutStore } from "@/lib/store/layout-store";
import type { PanelController } from "@/lib/hooks/use-panel-resize";
import { clamp } from "@/lib/utils";

export interface ArtifactDockProps {
  /** The resizable panel's id and drag handle. */
  panel: Pick<PanelController, "id" | "handleProps">;
  /** Wide enough to dock beside the conversation (xl). */
  docked: boolean;
  /** The rail has something to show and the user has it open. */
  shown: boolean;
  onClose: () => void;
  /** The rail itself, mounted once and placed by breakpoint. */
  children: React.ReactNode;
}

/**
 * Where the side panel lives: docked on the right at xl, a draggable bottom
 * sheet below it. Exactly one of the two renders, because each would otherwise
 * be a second live preview iframe running the same artifact's scripts.
 */
export function ArtifactDock({ panel, docked, shown, onClose, children }: ArtifactDockProps) {
  return (
    <>
      {/* A plain aside, not a motion.aside: binding framer's `animate` to a
          live drag value would put a React render back in the pointermove path. */}
      {docked && shown && (
        <ResizeHandle {...panel.handleProps} orientation="vertical" className="hidden xl:block" />
      )}
      <aside
        id={panel.id}
        className="atlas-panel hidden w-[var(--atlas-chat-artifact,0px)] shrink-0 overflow-hidden xl:block"
      >
        {docked && shown && (
          <div className="h-full w-[var(--atlas-chat-artifact,0px)] border-l border-border">
            {children}
          </div>
        )}
      </aside>

      <AnimatePresence>
        {!docked && shown && (
          <ArtifactSheet panelId={panel.id} onClose={onClose}>
            {children}
          </ArtifactSheet>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * The bottom sheet. Raw pointer events rather than framer's `drag`, which
 * translates the element: the box has to grow, or the artifact just slides off
 * the bottom of the screen instead of revealing more of itself.
 */
function ArtifactSheet({
  panelId,
  onClose,
  children,
}: {
  panelId: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const fraction = useLayoutStore((s) => s.chatSheetFraction);
  const setFraction = useLayoutStore((s) => s.setChatSheetFraction);
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{
    startY: number;
    startPx: number;
    fraction: number;
    velocity: number;
    lastY: number;
    lastT: number;
  } | null>(null);

  const grabber: React.HTMLAttributes<HTMLDivElement> & { tabIndex: number } = {
    role: "separator",
    tabIndex: 0,
    "aria-orientation": "horizontal",
    "aria-label": "Resize artifact sheet",
    "aria-controls": panelId,
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        startY: e.clientY,
        startPx: sheetRef.current?.offsetHeight ?? 0,
        fraction,
        velocity: 0,
        lastY: e.clientY,
        lastT: performance.now(),
      };
      document.body.classList.add("atlas-resizing-y");
      document.body.setAttribute("data-atlas-resizing", "");
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      const vh = window.innerHeight;
      // Dragging up (negative delta) makes the sheet taller.
      const px = clamp(d.startPx - (e.clientY - d.startY), vh * 0.2, vh * 0.92);
      const now = performance.now();
      d.velocity = ((e.clientY - d.lastY) / Math.max(1, now - d.lastT)) * 1000;
      d.lastY = e.clientY;
      d.lastT = now;
      d.fraction = px / vh;
      if (sheetRef.current) sheetRef.current.style.height = `${Math.round(px)}px`;
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      document.body.classList.remove("atlas-resizing-y");
      document.body.removeAttribute("data-atlas-resizing");
      if (!d) return;
      // Flung down from the lowest stop, or dragged under it: close instead of
      // leaving a sliver of sheet on screen.
      if (d.fraction < SHEET_MIN || (d.velocity > 500 && d.fraction <= SHEET_SNAPS[0])) {
        onClose();
        return;
      }
      const snapped = snapFraction(d.fraction, SHEET_SNAPS, d.velocity);
      // Written before the state lands so the transition animates from where
      // the finger left off rather than jumping a frame first.
      if (sheetRef.current) sheetRef.current.style.height = `${(snapped * 100).toFixed(2)}dvh`;
      setFraction(snapped);
    },
    onKeyDown: (e) => {
      const idx = SHEET_SNAPS.indexOf(snapFraction(fraction, SHEET_SNAPS, 0));
      const next = e.key === "ArrowUp" ? idx + 1 : e.key === "ArrowDown" ? idx - 1 : null;
      if (next === null) return;
      e.preventDefault();
      if (next < 0) {
        onClose();
        return;
      }
      setFraction(SHEET_SNAPS[Math.min(next, SHEET_SNAPS.length - 1)]);
    },
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 xl:hidden"
    >
      <div className="absolute inset-0 bg-background/60 backdrop-blur-sm" onClick={onClose} />
      {/* Height, not `top-12`, and `dvh` because on iOS `vh` is the large
          viewport, which runs under the URL bar. */}
      <motion.div
        ref={sheetRef}
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", stiffness: 320, damping: 34 }}
        style={{ height: `${(fraction * 100).toFixed(2)}dvh` }}
        className="atlas-panel absolute inset-x-0 bottom-0 flex max-h-[calc(100dvh-4rem)] flex-col overflow-hidden rounded-t-2xl bg-surface"
      >
        <div
          {...grabber}
          className="group flex h-6 shrink-0 cursor-row-resize touch-none items-center justify-center"
        >
          <span
            aria-hidden
            className="h-1 w-10 rounded-full bg-border-strong transition-colors group-hover:bg-action group-active:bg-action"
          />
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </motion.div>
    </motion.div>
  );
}
