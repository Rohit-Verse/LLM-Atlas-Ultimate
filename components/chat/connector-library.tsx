"use client";

import * as React from "react";
import { ChevronRight, FileText, Loader2, MessageSquareQuote, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPrompt, readResource } from "@/lib/mcp/client";
import { isFailure } from "@/lib/mcp/protocol";
import type { Connector } from "@/lib/mcp/registry";
import type { McpPrompt } from "@/lib/mcp/resources";
import { uuid, type Attachment } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

/**
 * A connector's prompts and resources, for the user to pick from.
 *
 * Prompts are the user's to choose (that is what the MCP spec means them for),
 * so they live here rather than in the model's tool list: "Use" fills the
 * composer with the prompt's text, asking for its arguments first. Resources
 * can be attached to the next message directly; the model can also read them
 * itself through the connector's read tool.
 */
export function ConnectorLibrary({
  connector,
  onUsePrompt,
  onAttach,
}: {
  connector: Connector;
  onUsePrompt?: (text: string) => void;
  onAttach?: (attachment: Attachment) => void;
}) {
  const prompts = connector.prompts ?? [];
  const resources = connector.resources ?? [];
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [filling, setFilling] = React.useState<McpPrompt | null>(null);
  const [args, setArgs] = React.useState<Record<string, string>>({});
  if (!prompts.length && !resources.length) return null;

  async function insertPrompt(p: McpPrompt, values: Record<string, string>) {
    if (!onUsePrompt) return;
    setBusy(`p:${p.name}`);
    setError(null);
    const text = await getPrompt(connector, p.name, values);
    setBusy(null);
    if (isFailure(text)) return setError(text.error);
    setFilling(null);
    onUsePrompt(text);
  }

  async function attach(uri: string, name: string, mime?: string) {
    if (!onAttach) return;
    setBusy(`r:${uri}`);
    setError(null);
    const text = await readResource(connector, uri);
    setBusy(null);
    if (isFailure(text)) return setError(text.error);
    onAttach({ id: uuid(), name: name || uri, kind: "text", mime: mime ?? "text/plain", size: text.length, text });
  }

  const summary = [
    prompts.length ? `${prompts.length} prompt${prompts.length === 1 ? "" : "s"}` : "",
    resources.length ? `${resources.length} resource${resources.length === 1 ? "" : "s"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="mt-1 pl-6">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
        {summary}
      </button>
      {open && (
        <div className="mt-1 space-y-1">
          {error && <p className="text-2xs text-danger">{error}</p>}
          {prompts.map((p) => (
            <div key={`p:${p.name}`} className="rounded-md bg-surface px-2 py-1">
              <div className="flex items-center gap-2 text-xs">
                <MessageSquareQuote className="size-3.5 shrink-0 text-action" aria-hidden />
                <span className="min-w-0 flex-1 truncate" title={p.description}>
                  {p.title || p.name}
                </span>
                {onUsePrompt && (
                  <button
                    disabled={busy === `p:${p.name}`}
                    onClick={() => {
                      if (p.arguments?.length) {
                        setArgs({});
                        setFilling(p);
                      } else void insertPrompt(p, {});
                    }}
                    className="text-2xs font-medium text-muted-foreground hover:text-action"
                  >
                    {busy === `p:${p.name}` ? <Loader2 className="size-3 animate-spin" /> : "Use"}
                  </button>
                )}
              </div>
              {filling?.name === p.name && (
                <form
                  className="mt-1.5 space-y-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void insertPrompt(p, args);
                  }}
                >
                  {p.arguments!.map((a) => (
                    <input
                      key={a.name}
                      required={a.required}
                      value={args[a.name] ?? ""}
                      onChange={(e) => setArgs((v) => ({ ...v, [a.name]: e.target.value }))}
                      placeholder={`${a.name}${a.required ? "" : " (optional)"}${a.description ? ` — ${a.description}` : ""}`}
                      className="h-7 w-full rounded-md border border-border bg-surface-2/50 px-2 text-xs outline-none focus:border-action/40"
                    />
                  ))}
                  <div className="flex justify-end gap-1.5">
                    <Button type="button" size="sm" variant="ghost" className="h-7 text-2xs" onClick={() => setFilling(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" variant="primary" className="h-7 text-2xs">
                      Insert
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ))}
          {resources.map((r) => (
            <div key={`r:${r.uri}`} className="flex items-center gap-2 rounded-md bg-surface px-2 py-1 text-xs">
              <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={r.uri}>
                {r.title || r.name || r.uri}
              </span>
              {onAttach && (
                <button
                  disabled={busy === `r:${r.uri}`}
                  onClick={() => void attach(r.uri, r.title || r.name, r.mimeType)}
                  className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-action"
                >
                  {busy === `r:${r.uri}` ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <>
                      <Paperclip className="size-3" /> Attach
                    </>
                  )}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
