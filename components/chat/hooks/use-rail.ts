"use client";

import * as React from "react";
import {
  autoOpen,
  autoTab,
  railShown,
  type OpenReason,
  type RailSignals,
  type RailTab,
} from "@/lib/chat/rail-state";
import { useLayoutStore } from "@/lib/store/layout-store";

/**
 * Whether the side panel is open and which tab it shows.
 *
 * The rules live in `lib/chat/rail-state.ts`, where they are tested; this holds
 * the state they read. The rail follows the work — a build opens Run, a
 * finished artifact opens Preview — right up until the user disagrees, by
 * picking a tab or closing it, and then their choice holds for the turn.
 */
export function useRail(signals: RailSignals, conversationId: string | null) {
  const [open, setOpen] = React.useState(false);
  const [pinnedTab, setPinnedTab] = React.useState(false);
  const [closedThisTurn, setClosedThisTurnState] = React.useState(false);
  // Mirrored in a ref, written at the same moment: a turn calls `openRail` from
  // the closure of the render in which it was sent, which still holds the
  // previous turn's "closed" — so a rail closed once never opened for a build
  // again.
  const closedRef = React.useRef(false);
  const setClosedThisTurn = React.useCallback((v: boolean) => {
    closedRef.current = v;
    setClosedThisTurnState(v);
  }, []);
  const tab = useLayoutStore((s) => s.chatRailTab);
  const setTab = useLayoutStore((s) => s.setChatRailTab);

  const pickTab = React.useCallback(
    (next: RailTab) => {
      setPinnedTab(true);
      setTab(next);
    },
    [setTab],
  );

  const user = React.useMemo(
    () => ({ open, closedThisTurn, pinnedTab }),
    [open, closedThisTurn, pinnedTab],
  );
  const shown = railShown(signals, user);

  // Auto-open and auto-focus, both from the same rules, on observed changes.
  const fileCount = signals.workspaceFileCount + signals.producedFileCount;
  const prior = React.useRef({ artifacts: signals.artifactCount, files: fileCount });
  React.useEffect(() => {
    const event = {
      artifactAppeared: signals.artifactCount > prior.current.artifacts,
      filesAppeared: fileCount > prior.current.files,
    };
    prior.current = { artifacts: signals.artifactCount, files: fileCount };
    if (autoOpen(signals, user, event)) setOpen(true);
    const next = autoTab(signals, user, event);
    if (next) setTab(next);
  }, [signals, user, fileCount, setTab]);

  // A new conversation starts with nothing seen and nothing decided.
  React.useEffect(() => {
    prior.current = { artifacts: 0, files: 0 };
    setPinnedTab(false);
    setClosedThisTurn(false);
  }, [conversationId, setClosedThisTurn]);

  /** Open it, unless the user closed it this turn. */
  const openRail = React.useCallback((reason: OpenReason) => {
    void reason; // named for the reader
    if (!closedRef.current) setOpen(true);
  }, []);

  /** Closing is a decision, and it has to outlast the next tool call. */
  const close = React.useCallback(() => {
    setOpen(false);
    setClosedThisTurn(true);
  }, [setClosedThisTurn]);

  /** A new turn hands the rail back to the choreography. */
  const newTurn = React.useCallback(() => {
    setPinnedTab(false);
    setClosedThisTurn(false);
  }, [setClosedThisTurn]);

  return { open, setOpen, shown, tab, pickTab, openRail, close, newTurn };
}
