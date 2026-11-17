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
 * click resumes exactly the call that raised it. A second request while one is
 * open is refused rather than queued: stacked prompts would make it ambiguous
 * which call a click approved.
 */
export function useExtensions() {
  // Whether anything is installed, so the `skill` tool isn't offered into an
  // empty registry.
  const [skillCount, setSkillCount] = React.useState(0);
  const [connectors, setConnectors] = React.useState<Connector[]>([]);
  const [pending, setPending] = React.useState<{
    pending: PendingApproval;
    resolve: (approved: boolean) => void;
  } | null>(null);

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
        setPending((current) => {
          if (current) {
            resolve(false);
            return current;
          }
          return { pending: p, resolve };
        });
      }),
    [],
  );

  const decide = React.useCallback(
    (approved: boolean, remember: ApprovalRule | null) => {
      setPending((current) => {
        if (!current) return null;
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
        current.resolve(approved);
        return null;
      });
    },
    [connectors, refreshConnectors],
  );

  return {
    skillCount,
    connectors,
    refreshSkills,
    refreshConnectors,
    pendingApproval: pending?.pending ?? null,
    requestApproval,
    decide,
  };
}
