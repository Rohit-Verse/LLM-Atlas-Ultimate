"use client";

import * as React from "react";
import { setRule, type ApprovalRule, type PendingApproval } from "@/lib/mcp/approval";
import { listEnabledConnectors, updateConnector, type Connector } from "@/lib/mcp/registry";
import { listEnabledSkills } from "@/lib/skills/registry";
import { useSettingsStore } from "@/lib/store/settings-store";

/**
 * Installed skills and connectors, and the approval prompt their tools raise.
 *
 * The prompt parks the tool loop on a promise that `decide` resolves, so a
 * click resumes exactly the call that raised it. Requests wait their turn: one
 * is on screen at a time and a click answers that one, so it is never unclear
 * which call was approved, and none is refused for arriving second.
 */

interface Waiting {
  pending: PendingApproval;
  resolve: (approved: boolean) => void;
}

export function useExtensions() {
  // Whether anything is installed, so the `skill` tool isn't offered into an
  // empty registry.
  const [skillCount, setSkillCount] = React.useState(0);
  const [connectors, setConnectors] = React.useState<Connector[]>([]);
  // Read through the ref, shown through the state: answering must happen once,
  // and React may run a state updater twice.
  const [waiting, setWaiting] = React.useState<Waiting[]>([]);
  const waitingRef = React.useRef<Waiting[]>([]);
  const setQueue = React.useCallback((next: Waiting[]) => {
    waitingRef.current = next;
    setWaiting(next);
  }, []);

  const refreshSkills = React.useCallback(() => {
    void listEnabledSkills()
      .then((s) => setSkillCount(s.length))
      .catch(() => setSkillCount(0));
  }, []);
  React.useEffect(refreshSkills, [refreshSkills]);

  const refreshConnectors = React.useCallback(() => {
    void listEnabledConnectors()
      .then(setConnectors)
      .catch(() => setConnectors([]));
  }, []);
  React.useEffect(refreshConnectors, [refreshConnectors]);

  const requestApproval = React.useCallback(
    (p: PendingApproval) =>
      new Promise<boolean>((resolve) => {
        setQueue([...waitingRef.current, { pending: p, resolve }]);
      }),
    [setQueue],
  );

  /** The run was stopped, so nobody will answer what is waiting. */
  const dropApprovals = React.useCallback(() => {
    const dropped = waitingRef.current;
    if (!dropped.length) return;
    setQueue([]);
    for (const w of dropped) w.resolve(false);
  }, [setQueue]);

  const decide = React.useCallback(
    (approved: boolean, remember: ApprovalRule | null) => {
      const [current, ...rest] = waitingRef.current;
      if (!current) return;
      if (remember) {
        // Per tool, never per surface, so one yes is never a blank cheque.
        // Atlas's own tools remember in settings; a connector's choice lives
        // on the connector record, where it is shown and revoked.
        if (current.pending.surface === "atlas") {
          useSettingsStore.getState().setToolRule(current.pending.toolName, remember);
        } else {
          const connector = connectors.find((c) => c.id === current.pending.connectorId);
          if (connector) {
            void updateConnector(connector.id, {
              approvals: setRule(connector.approvals, current.pending.toolName, remember),
            }).then(refreshConnectors);
          }
        }
      }
      // A remembered answer is also the answer for the same tool further back.
      const answered = (w: Waiting) =>
        remember !== null &&
        w.pending.connectorId === current.pending.connectorId &&
        w.pending.toolName === current.pending.toolName;
      setQueue(rest.filter((w) => !answered(w)));
      current.resolve(approved);
      for (const w of rest) if (answered(w)) w.resolve(approved);
    },
    [connectors, refreshConnectors, setQueue],
  );

  return {
    skillCount,
    connectors,
    refreshSkills,
    refreshConnectors,
    pendingApproval: waiting[0]?.pending ?? null,
    requestApproval,
    decide,
    dropApprovals,
  };
}
