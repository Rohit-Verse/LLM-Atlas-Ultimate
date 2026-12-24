"use client";

/** The other services Atlas may read from and act in. */

import * as React from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { ConnectorLibrary } from "@/components/chat/connector-library";
import { Group, Item, Lead, List, Problem, Row, Skeletons, SwitchRow, TextRow } from "@/components/settings/parts";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Switch } from "@/components/ui/switch";
import { setRule, type ApprovalRule } from "@/lib/mcp/approval";
import { connectAndDiscover } from "@/lib/mcp/client";
import { OAUTH_CHANNEL, openSignIn, signOut, startSignIn } from "@/lib/mcp/oauth";
import { isFailure, namespacedToolName } from "@/lib/mcp/protocol";
import { deleteConnector, getConnector, listConnectors, saveConnector, setConnectorEnabled, updateConnector, type Connector } from "@/lib/mcp/registry";
import { maskKey, useKeysStore } from "@/lib/store/keys-store";
import { usePanels } from "@/lib/store/panels-store";
import { useSettingsStore } from "@/lib/store/settings-store";

const SIGN_IN_FIRST = "This connector needs you to sign in";

export function ConnectorsSection() {
  const [list, setList] = React.useState<Connector[] | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [doomed, setDoomed] = React.useState<Connector | null>(null);
  /** Those that answered that one has to sign in, with what they said about where. */
  const [closed, setClosed] = React.useState<Record<string, string | undefined>>({});
  const read = React.useCallback(() => void listConnectors().then(setList, () => setList([])), []);
  React.useEffect(read, [read]);

  const connect = React.useCallback(
    async (c: Connector) => {
      setBusy(c.id);
      setError(null);
      const r = await connectAndDiscover(c);
      setBusy(null);
      if (isFailure(r)) {
        if (r.needsSignIn) setClosed((m) => ({ ...m, [c.id]: r.wwwAuthenticate }));
        else setError(r.error);
      }
      read();
      return r;
    },
    [read],
  );

  // A sign-in ends in a window of its own, which says so here.
  React.useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(OAUTH_CHANNEL);
    channel.onmessage = async (e: MessageEvent<{ ok: boolean; connectorId?: string; error?: string }>) => {
      setBusy(null);
      const c = e.data.ok && e.data.connectorId ? await getConnector(e.data.connectorId) : null;
      if (!c) return setError(e.data.error ?? "The sign-in was not finished.");
      setClosed(({ [c.id]: _open, ...rest }) => rest);
      void connect(c);
    };
    return () => channel.close();
  }, [connect]);

  /** The window opens in the click itself, or the browser blocks it. Where it goes is known a moment later. */
  const signIn = async (c: Connector) => {
    setError(null);
    const win = window.open("about:blank", "atlas-connector-signin", "width=520,height=720");
    setBusy(c.id);
    const started = await startSignIn(c, closed[c.id]);
    if ("error" in started) {
      win?.close();
      setBusy(null);
      return setError(started.error);
    }
    openSignIn(win, started.url);
  };

  if (!list) return <Skeletons />;

  return (
    <>
      <Lead>Let Atlas read from the services you use and act in them. It asks before it uses one of their tools, until you tell it otherwise.</Lead>
      {error && <Problem>{error}</Problem>}
      <List>
        {list.map((c) => {
          const wants = c.id in closed || !!c.lastError?.startsWith(SIGN_IN_FIRST);
          return (
            <Item
              key={c.id}
              name={c.name}
              dim={!c.enabled}
              note={busy === c.id ? "Connecting …" : wants ? "Sign in to use it" : (c.lastError ?? `${c.tools.length} ${c.tools.length === 1 ? "tool" : "tools"} from ${hostOf(c.url)}`)}
              below={<Tools connector={c} onChange={read} />}
            >
              {wants ? (
                <Button size="sm" variant="primary" disabled={busy === c.id} onClick={() => void signIn(c)}>
                  Sign in
                </Button>
              ) : (
                <>
                  {c.oauth && c.sealedToken && (
                    <Button size="sm" variant="ghost" onClick={() => void signOut(c).then(read)}>
                      Sign out
                    </Button>
                  )}
                  <IconButton label={`Connect ${c.name} again`} disabled={busy === c.id} onClick={() => void connect(c)}>
                    <RefreshCw />
                  </IconButton>
                </>
              )}
              <IconButton label={`Remove ${c.name}`} onClick={() => setDoomed(c)}>
                <Trash2 />
              </IconButton>
              <Switch checked={c.enabled} aria-label={`Use ${c.name}`} onCheckedChange={(v) => void setConnectorEnabled(c.id, v).then(read)} />
            </Item>
          );
        })}
      </List>
      {adding ? (
        <Add
          onCancel={() => setAdding(false)}
          onAdded={async (c) => {
            const r = await connect(c);
            // One that waits for a sign-in is in the list, with its button.
            if (!isFailure(r) || r.needsSignIn) setAdding(false);
          }}
        />
      ) : (
        <Button onClick={() => setAdding(true)}>Add a connector</Button>
      )}
      <GitHub />
      <ConfirmDialog
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(null)}
        title="Remove this connector?"
        description={`Atlas forgets the address of “${doomed?.name}”, your sign-in there and what you allowed it.`}
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (doomed) void deleteConnector(doomed.id).then(read);
          setDoomed(null);
        }}
      />
    </>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const RULES: { value: ApprovalRule; label: string }[] = [
  { value: "ask", label: "Ask every time" },
  { value: "always", label: "Allow always" },
  { value: "never", label: "Never" },
];

/** What a connector brings, and what may be used without asking. */
function Tools({ connector: c, onChange }: { connector: Connector; onChange: () => void }) {
  const intoMessage = usePanels((s) => s.intoMessage);
  return (
    <>
      <ConnectorLibrary
        connector={c}
        onUsePrompt={intoMessage ? (text) => intoMessage({ text }) : undefined}
        onAttach={intoMessage ? (attachment) => intoMessage({ attachment }) : undefined}
      />
      {c.tools.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer rounded-md text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">What it may do</summary>
          <ul className="mt-1.5 space-y-1.5">
            {c.tools.map((t) => {
              const key = namespacedToolName(c.id, t.name);
              return (
                <li key={t.name} className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm" title={t.description}>
                    {t.name}
                  </span>
                  <select
                    value={c.approvals[key] ?? "ask"}
                    aria-label={`What ${t.name} may do`}
                    onChange={(e) => void updateConnector(c.id, { approvals: setRule(c.approvals, key, e.target.value as ApprovalRule) }).then(onChange)}
                    className="h-8 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    {RULES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </>
  );
}

function Add({ onAdded, onCancel }: { onAdded: (c: Connector) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <form
      className="rounded-lg border border-border px-4 pb-4 pt-1"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const saved = await saveConnector({ name, url, token: token || undefined });
        if ("error" in saved) setError(saved.error);
        else await onAdded(saved);
        setBusy(false);
      }}
    >
      <TextRow label="Address" note="Of an MCP server. The service you want to connect tells you which it is." value={url} onChange={setUrl} placeholder="https://example.com/mcp" />
      <TextRow label="Name" value={name} onChange={setName} placeholder="Company wiki" />
      <TextRow label="Key" note="Only if the service gave you one. It is kept encrypted in this browser and sent to this service alone." value={token} onChange={setToken} secret />
      {error && <Problem>{error}</Problem>}
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!url.trim() || busy}>
          {busy ? "Connecting …" : "Connect"}
        </Button>
      </div>
    </form>
  );
}

/** Reading repositories needs no connector. */
function GitHub() {
  const on = useSettingsStore((s) => s.github);
  const toggle = useSettingsStore((s) => s.toggle);
  const key = useKeysStore((s) => s.githubKey);
  const setKey = useKeysStore((s) => s.setGithubKey);
  const [draft, setDraft] = React.useState("");
  return (
    <Group title="GitHub">
      <SwitchRow label="Let Atlas read GitHub" note="To answer questions about code there. It only reads: it cannot change anything." on={on} onChange={() => toggle("github")} />
      {on &&
        (key ? (
          <Row label="Your access token" note={maskKey(key)}>
            <Button size="sm" onClick={() => setKey("")}>
              Remove it
            </Button>
          </Row>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) setKey(draft.trim());
              setDraft("");
            }}
          >
            <TextRow
              label="Access token"
              note="Only needed for private repositories. A fine-grained token that may read contents is enough. It is kept encrypted in this browser."
              value={draft}
              onChange={setDraft}
              placeholder="github_pat_…"
              secret
            />
            <Button size="sm" type="submit" disabled={!draft.trim()}>
              Save it
            </Button>
          </form>
        ))}
    </Group>
  );
}
