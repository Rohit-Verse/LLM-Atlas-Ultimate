"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useGo } from "@/components/workbench/use-go";
import { useSide } from "@/components/workbench/menu";
import { useAtlasEvent } from "@/lib/atlas-events";
import { useKeysStore } from "@/lib/store/keys-store";
import { usePanels, type SettingsSection } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";

const SearchWindow = dynamic(() => import("@/components/search/search-window").then((m) => m.SearchWindow), { ssr: false });
const SettingsWindow = dynamic(() => import("@/components/settings/settings-window").then((m) => m.SettingsWindow), { ssr: false });
const ConnectKeyDialog = dynamic(() => import("@/components/keys/connect-key-dialog").then((m) => m.ConnectKeyDialog), { ssr: false });

const SECTIONS = new Set<string>(["general", "keys", "memory", "skills", "connectors", "code", "computer", "voice", "shortcuts", "plan"] satisfies SettingsSection[]);

/** True from the first time on: what was loaded stays, so that it can close as it opened. */
function useMet(now: boolean): boolean {
  const [met, setMet] = React.useState(now);
  if (now && !met) setMet(true);
  return met || now;
}

/**
 * What can be opened over any page, and the keys that do it. None of it is
 * loaded before it is wanted.
 */
export function Overlays() {
  const searching = useMet(useUIStore((s) => s.commandOpen));
  const settings = useMet(usePanels((s) => s.settings !== null));
  const keys = useMet(useKeysStore((s) => s.keyModalOpen));
  const side = useSide();
  const { startNew } = useGo();
  const [said, setSaid] = React.useState("");

  useAtlasEvent("announce", (d) => d.message && setSaid(d.message));

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const panels = usePanels.getState();
      const act =
        key === "k" && !e.shiftKey
          ? () => useUIStore.getState().toggleCommand()
          : key === "o" && e.shiftKey
            ? () => startNew(side)
            : key === "/"
              ? () => (panels.settings === "shortcuts" ? panels.closeSettings() : panels.openSettings("shortcuts"))
              : key === "," && !e.shiftKey
                ? () => panels.openSettings()
                : null;
      if (!act) return;
      e.preventDefault();
      act();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [side, startNew]);

  return (
    <>
      {/* For who cannot see that something has changed. */}
      <div aria-live="polite" role="status" className="sr-only">
        {said}
      </div>
      <React.Suspense>
        <FromAddress />
      </React.Suspense>
      {searching && <SearchWindow />}
      {settings && <SettingsWindow />}
      {keys && <ConnectKeyDialog />}
    </>
  );
}

/** `?settings=keys` and `?ask=help`: where links and the old addresses lead. Taken out once it is done. */
function FromAddress() {
  const params = useSearchParams();
  const section = params.get("settings");
  const ask = params.has("ask");
  React.useEffect(() => {
    if (!section && !ask) return;
    if (section) usePanels.getState().openSettings(SECTIONS.has(section) ? (section as SettingsSection) : "general");
    if (ask) usePanels.getState().setAsk(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("settings");
    url.searchParams.delete("ask");
    window.history.replaceState(null, "", url);
  }, [section, ask]);
  return null;
}
