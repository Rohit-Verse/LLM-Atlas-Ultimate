"use client";

/** Who searches the web for Atlas, and with which key. */

import * as React from "react";
import { Choice, Group, Row, TextRow } from "@/components/settings/parts";
import { providerById, SEARCH_PROVIDERS, type SearchProviderId } from "@/lib/research/providers";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";

const CHOICES = Object.values(SEARCH_PROVIDERS).map((p) => ({ value: p.id, label: p.needsKey ? p.label : "Built in" }));

export function WebSearchSettings() {
  const chosen = providerById(useSettingsStore((s) => s.searchProvider));
  const set = useSettingsStore((s) => s.set);
  const key = useKeysStore((s) => s.searchKey);
  const setKey = useKeysStore((s) => s.setSearchKey);

  const choose = (id: SearchProviderId) => {
    if (id === chosen.id) return;
    // A key belongs to the service it came from, and must not be sent to another.
    setKey("");
    set({ searchProvider: id });
  };

  return (
    <Group title="Web search">
      <Row
        label="Who searches"
        note={
          chosen.needsKey
            ? "It searches the whole web with a key of your own."
            : "Free. Search engines sometimes refuse it, and then only Wikipedia and a few other open sources are left."
        }
        stacked
      >
        <Choice label="Who searches" value={chosen.id} options={CHOICES} onChange={choose} />
      </Row>
      {chosen.needsKey && (
        <TextRow
          label={`Your key for ${chosen.label}`}
          note={
            <>
              Kept encrypted in this browser.{" "}
              <a href={chosen.keyUrl} target="_blank" rel="noreferrer" className="font-medium text-foreground hover:underline">
                Get a key
              </a>
            </>
          }
          value={key}
          onChange={setKey}
          placeholder="Paste it here"
          secret
        />
      )}
    </Group>
  );
}
