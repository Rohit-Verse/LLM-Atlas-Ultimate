"use client";

import * as React from "react";
import { Bot, Plug, Sparkles, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppLink } from "@/components/nav/app-link";
import { useCodeStore } from "@/lib/store/code-store";
import { BUILTIN_ROLES } from "@/lib/engine/orchestrator";
import { listEnabledSkills } from "@/lib/skills/registry";
import { listEnabledConnectors } from "@/lib/mcp/registry";

const AGENT_TEMPLATE = `---
name: Migrator
tools: read-only
max-iterations: 8
---
You are a sub-agent that plans database migrations. Read the schema and the
code that uses it, then report what would change and in what order.
`;

/**
 * Sub-agent roles, and the skills and connectors the agent can use.
 *
 * Custom roles are files in the project (`.atlas/agents/*.md`), so they travel
 * with it; skills and connectors are shared with Chat and managed there.
 */
export function ConfigExtensions({ onClose }: { onClose: () => void }) {
  const paths = useCodeStore((s) => s.paths);
  const custom = paths.filter((p) => p.startsWith(".atlas/agents/") && p.endsWith(".md"));
  const [skills, setSkills] = React.useState<string[] | null>(null);
  const [connectors, setConnectors] = React.useState<string[] | null>(null);

  React.useEffect(() => {
    listEnabledSkills()
      .then((l) => setSkills(l.map((s) => s.name)))
      .catch(() => setSkills([]));
    listEnabledConnectors()
      .then((l) => setConnectors(l.filter((c) => c.enabled).map((c) => c.name)))
      .catch(() => setConnectors([]));
  }, []);

  const open = (path: string) => {
    onClose();
    void useCodeStore.getState().openFile(path);
  };

  return (
    <>
      <section>
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Bot className="size-3.5" /> Sub-agents
        </h3>
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {Object.values(BUILTIN_ROLES).map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
              <span>
                <code>{r.id}</code> <span className="text-muted-foreground">built in</span>
              </span>
              <span className="text-2xs text-muted-foreground">{r.readonly ? "read-only" : "can edit files"}</span>
            </div>
          ))}
          {custom.map((p) => (
            <button key={p} onClick={() => open(p)} className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs hover:bg-surface-2/60">
              <code>{p.slice(".atlas/agents/".length, -3)}</code>
              <span className="text-2xs text-muted-foreground">{p}</span>
            </button>
          ))}
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="text-2xs text-muted-foreground">A file in .atlas/agents/ adds a role the agent can start with the task tool.</p>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              onClose();
              let name = "migrator";
              for (let i = 2; paths.includes(`.atlas/agents/${name}.md`); i++) name = `migrator-${i}`;
              await useCodeStore.getState().createFile(`.atlas/agents/${name}.md`, AGENT_TEMPLATE);
            }}
          >
            <Plus className="size-3.5" /> New role
          </Button>
        </div>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Sparkles className="size-3.5" /> Skills and connectors
        </h3>
        <div className="space-y-1.5 rounded-xl border border-border px-3 py-2 text-xs">
          <p className="flex items-start gap-1.5">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span>
              {skills === null ? "…" : skills.length ? skills.join(", ") : "No skills enabled."}
            </span>
          </p>
          <p className="flex items-start gap-1.5">
            <Plug className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span>
              {connectors === null ? "…" : connectors.length ? connectors.join(", ") : "No connectors enabled."}
            </span>
          </p>
        </div>
        <p className="mt-1.5 text-2xs text-muted-foreground">
          Shared with Chat, where they are added and switched on.{" "}
          <AppLink href="/chat" className="text-action underline-offset-2 hover:underline">
            Manage in Chat
          </AppLink>
          . Connector calls always ask before they run.
        </p>
      </section>
    </>
  );
}
