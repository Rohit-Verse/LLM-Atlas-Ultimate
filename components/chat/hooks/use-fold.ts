"use client";

import * as React from "react";
import { getModelById } from "@/lib/catalog";
import { keepRecentFor, planCompaction, type FoldSummary } from "@/lib/chat/compact";
import { paidUsd } from "@/lib/chat/paid";
import { lexicalEmbedder } from "@/lib/chat/embed";
import { loadFoldSummary, saveFoldSummary } from "@/lib/chat/fold-repo";
import { indexFoldedTurns } from "@/lib/chat/recall";
import { runFoldSummary } from "@/lib/chat/summarize-run";
import type { WireEvent } from "@/lib/agent-core/loop";
import { THINKING } from "@/lib/agent-core/thinking";
import { postSSE } from "@/lib/sse-client";
import { useChatStore } from "@/lib/store/chat-store";
import { useUIStore } from "@/lib/store/ui-store";

export interface FoldNoticeState {
  count: number;
  ids: string[];
  /** Atlas did it, to make room, rather than the person. */
  auto: boolean;
}

/**
 * Folding earlier turns out of what the model sees, in place.
 *
 * The conversation id never changes: earlier turns are marked `folded`, stop
 * being sent, and stay in the transcript behind a disclosure. After a fold the
 * folded turns are indexed for recall and the model writes a summary to stand
 * in for them — not awaited, because it is a whole model round trip and the
 * fold happens on the send path.
 */
export function useFold(activeId: string | null, keyHeaders: Record<string, string>) {
  const foldMessages = useChatStore((s) => s.foldMessages);
  const [notice, setNotice] = React.useState<FoldNoticeState | null>(null);
  /**
   * The model-written stand-in for the folded turns. State for the meter, and
   * a ref for the async request builders, which were captured before it
   * landed. `applyFold` checks its fingerprint, so a stale one is ignored.
   */
  const [summary, setSummary] = React.useState<FoldSummary | null>(null);
  const summaryRef = React.useRef<FoldSummary | null>(null);
  React.useEffect(() => {
    summaryRef.current = summary;
  }, [summary]);

  const abortRef = React.useRef<AbortController | null>(null);
  const stopRef = React.useRef(false);
  const compactingRef = React.useRef(false);

  /** Abandon a summariser still running. Stop has to mean nothing is spending. */
  const stopSummary = React.useCallback(() => {
    stopRef.current = true;
    abortRef.current?.abort();
  }, []);

  // Cleared, then loaded, on a conversation change: without the clear,
  // conversation B would send A's summary for as long as the read took.
  React.useEffect(() => {
    setNotice(null);
    setSummary(null);
    if (!activeId) return;
    let cancelled = false;
    void loadFoldSummary(activeId).then((s) => {
      if (!cancelled && useChatStore.getState().activeId === activeId) setSummary(s);
    });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const runSummaryJob = React.useCallback(
    async (conversationId: string, modelId: string) => {
      stopRef.current = false;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const out = await runFoldSummary(
        { conversationId, model: modelId, messages: useChatStore.getState().messages },
        {
          // One plain completion: no tools, nothing written into the transcript.
          complete: async (system, user) => {
            let raw = "";
            let failed = false;
            for await (const ev of postSSE<WireEvent>(
              "/api/v1/router/chat",
              {
                modelId,
                freeSwap: true,
                thinkingTokens: THINKING.aside,
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: user },
                ],
              },
              ctrl.signal,
              keyHeaders,
            )) {
              if (ev.type === "delta") raw += ev.text;
              else if (ev.type === "error") failed = true;
            }
            if (failed) throw new Error("summary call failed");
            return raw;
          },
          // The conversation's own model, at its own rate.
          estimateUsd: (inputChars, outputChars) =>
            paidUsd(modelId, Math.ceil(inputChars / 4), Math.ceil(outputChars / 4)),
          save: saveFoldSummary,
          index: (msgs) => indexFoldedTurns(conversationId, msgs, lexicalEmbedder),
          shouldStop: () =>
            stopRef.current ||
            ctrl.signal.aborted ||
            useChatStore.getState().activeId !== conversationId,
        },
      );
      if (out.summary && useChatStore.getState().activeId === conversationId) {
        setSummary(out.summary);
      }
    },
    [keyHeaders],
  );

  /** Fold now. Returns whether anything was folded. */
  const compact = React.useCallback(
    async (auto = false) => {
      if (compactingRef.current) return false;
      const current = useChatStore.getState().messages;
      const modelId = useUIStore.getState().activeModelId;
      const plan = planCompaction(current, keepRecentFor(getModelById(modelId)?.contextWindow));
      if (!plan) return false;
      compactingRef.current = true;
      try {
        // One batched, persisted write, so a compacted thread stays compacted
        // after a reload.
        await foldMessages(plan.foldIds, true);
        setNotice({ count: plan.foldedCount, ids: plan.foldIds, auto });
        // A summary of the previous, smaller fold is stale the instant this lands.
        setSummary(null);
        const conversationId = useChatStore.getState().activeId;
        if (conversationId) void runSummaryJob(conversationId, modelId);
        return true;
      } finally {
        compactingRef.current = false;
      }
    },
    [foldMessages, runSummaryJob],
  );

  /** One-click undo, so an automatic fold is never a decision the user is stuck with. */
  const undo = React.useCallback(async () => {
    if (!notice) return;
    // Stop the summariser first, or it writes a summary of turns that are back.
    stopSummary();
    await foldMessages(notice.ids, false);
    setNotice(null);
    setSummary(null);
  }, [notice, foldMessages, stopSummary]);

  return { notice, setNotice, summary, summaryRef, compact, undo, stopSummary };
}
