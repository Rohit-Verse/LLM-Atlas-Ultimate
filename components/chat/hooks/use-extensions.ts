"use client";

import * as React from "react";
import { setRule, type ApprovalRule, type PendingApproval } from "@/lib/mcp/approval";
import { listEnabledConnectors, updateConnector, type Connector } from "@/lib/mcp/registry";
import { listEnabledSkills } from "@/lib/skills/registry";
import type { Skill } from "@/lib/skills/parse";
import { usePanels } from "@/lib/store/panels-store";
import { useSettingsStore } from "@/lib/store/settings-store";

/** Installed skills and connectors, and what the person decided about their tools for good. */
export function useExtensions() {
  const [skills, setSkills] = React.useState<Skill[]>([]);
  const [connectors, setConnectors] = React.useState<Connector[]>([]);

  const refreshSkills = React.useCallback(() => {
    void listEnabledSkills()
      .then(setSkills)
      .catch(() => setSkills([]));
  }, []);

  const refreshConnectors = React.useCallback(() => {
    void listEnabledConnectors()
      .then(setConnectors)
      .catch(() => setConnectors([]));
  }, []);

  // They are changed in Settings, which can be open over this.
  const settings = usePanels((s) => s.settings);
  React.useEffect(() => {
    refreshSkills();
    refreshConnectors();
  }, [settings, refreshSkills, refreshConnectors]);

  /**
   * "Always" or "never", per tool and never per service, so one yes is never a
   * blank cheque. Atlas's own tools remember in settings; a connector's choice
   * lives on the connector, where it is shown and can be taken back.
   */
  const remember = React.useCallback(
    (pending: PendingApproval, rule: ApprovalRule) => {
      if (pending.surface === "atlas") {
        useSettingsStore.getState().setToolRule(pending.toolName, rule);
        return;
      }
      const connector = connectors.find((c) => c.id === pending.connectorId);
      if (!connector) return;
      void updateConnector(connector.id, { approvals: setRule(connector.approvals, pending.toolName, rule) }).then(refreshConnectors);
    },
    [connectors, refreshConnectors],
  );

  return { skills, connectors, refreshSkills, refreshConnectors, remember };
}
