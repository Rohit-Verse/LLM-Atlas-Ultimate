"use client";

/** Which models can answer: the free ones Atlas brings, and those behind a key of one's own. */

import * as React from "react";
import { Check, Copy, Trash2 } from "lucide-react";
import { Group, Item, Lead, List } from "@/components/settings/parts";
import { WebSearchSettings } from "@/components/settings/web-search";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { PROVIDER_LIST } from "@/lib/catalog";
import { tierSummary } from "@/lib/catalog/free-tier-copy";
import { pickerSections } from "@/lib/catalog/picker";
import type { ProviderMeta } from "@/lib/catalog/providers";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useProviders } from "@/lib/hooks/use-providers";
import { bindingWindow, useQuota, type QuotaLane } from "@/lib/hooks/use-quota";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useKeysStore } from "@/lib/store/keys-store";
import { decodeSecret, useVaultStore } from "@/lib/store/vault-store";
import { cn } from "@/lib/utils";

/** How many models there are of each kind: the same numbers the model list shows. */
function useCounts(): { free: number; own: number } {
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();
  // The list is read from the snapshot, which React cannot see.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return React.useMemo(() => pickerSections(env).counts, [snapshot, env]);
}

export function KeysSection() {
  const { configured, loading } = useProviders();
  const mine = useKeysStore((s) => s.keysPresent);
  const quota = useQuota();
  const counts = useCounts();
  // What works comes first, then what is free to get, then the rest.
  const rank = (p: ProviderMeta) => (mine.includes(p.id) ? 0 : configured.includes(p.id) ? 1 : p.freeTier ? 2 : 3);
  const list = [...PROVIDER_LIST].sort((a, b) => rank(a) - rank(b));

  return (
    <>
      <Lead>
        {loading
          ? "Looking which models can answer."
          : counts.free > 0
            ? `${counts.free} models answer free of charge, without a key.${counts.own ? ` A key of your own opens ${counts.own} more, paid from your account there.` : ""}`
            : "Nothing here can answer yet. Several of these services give you a free key."}{" "}
        A key stays in this browser, encrypted, and goes along with each request. Atlas does not keep it.
      </Lead>
      <List>
        {list.map((p) => (
          <Provider key={p.id} meta={p} ready={configured.includes(p.id)} own={mine.includes(p.id)} lane={quota.lanes.find((l) => l.id === p.id)} />
        ))}
      </List>
      <WebSearchSettings />
      <OldSecrets />
    </>
  );
}

function Provider({ meta, ready, own, lane }: { meta: ProviderMeta; /** Atlas has a key for it. */ ready: boolean; own: boolean; lane?: QuotaLane }) {
  const openKey = useKeysStore((s) => s.setKeyModalOpen);
  const free = ready && !own && lane && bindingWindow(lane);
  return (
    <Item name={meta.name} note={free ? <Left window={free} /> : tierSummary(meta)}>
      {(own || ready) && (
        <span className="flex items-center gap-1.5 text-sm text-accent">
          <Check className="size-4" aria-hidden /> {own ? "Your key" : "Ready"}
        </span>
      )}
      <Button size="sm" variant={own || ready ? "ghost" : "secondary"} aria-label={`${own ? "Change the key for" : "Add a key for"} ${meta.name}`} onClick={() => openKey(true, meta.id)}>
        {own ? "Change" : ready ? "Use my own" : "Add a key"}
      </Button>
    </Item>
  );
}

/** What is left of what everybody here shares. */
export function Left({ window: w }: { window: NonNullable<ReturnType<typeof bindingWindow>> }) {
  return (
    <span className={cn("tnum", w.remaining === 0 && "text-danger")}>
      {w.remaining === 0
        ? `Used up. More from ${new Date(w.resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
        : `${w.remaining.toLocaleString("en-US")} of ${w.limit.toLocaleString("en-US")} free ${w.unit} left this ${w.window}`}
    </span>
  );
}

/**
 * The Vault let people keep "tool secrets" that no tool ever read. Nothing is
 * added to them any more, but what somebody put there is theirs to take out.
 */
function OldSecrets() {
  const secrets = useVaultStore((s) => s.secrets).filter((s) => !s.id.startsWith("seed-"));
  const remove = useVaultStore((s) => s.remove);
  if (!secrets.length) return null;
  return (
    <Group title="From the old Vault">
      <p className="mb-2 text-xs text-muted-foreground">Atlas does not use these. Copy what you still need, then delete it.</p>
      <List>
        {secrets.map((s) => (
          <Item key={s.id} name={s.name} note={s.note}>
            <IconButton label={`Copy ${s.name}`} onClick={() => void navigator.clipboard.writeText(decodeSecret(s.value)).then(() => toast("Copied"))}>
              <Copy />
            </IconButton>
            <IconButton label={`Delete ${s.name}`} onClick={() => remove(s.id)}>
              <Trash2 />
            </IconButton>
          </Item>
        ))}
      </List>
    </Group>
  );
}
