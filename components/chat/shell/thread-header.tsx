"use client";

import * as React from "react";
import {
  Activity,
  Code2,
  Compass,
  Download,
  FileText,
  FolderGit2,
  Globe,
  History,
  Package,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Settings2,
} from "lucide-react";
import { HistoryRail } from "@/components/chat/history-rail";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatUsd } from "@/lib/chat/cost";
import type { ConversationHealth } from "@/lib/chat/health";
import { cn } from "@/lib/utils";

export interface ThreadHeaderProps {
  /** The desktop history rail's panel handle. */
  history: { id: string; collapsed: boolean; toggle: () => void };
  historyToggleRef: React.Ref<HTMLButtonElement>;
  activeId: string | null;
  modelName?: string;
  projectName?: string | null;
  sessionCost: number;
  /** Null hides the context meter (an empty conversation). */
  health: ConversationHealth | null;
  hasArtifact: boolean;
  canExport: boolean;
  onToggleArtifact: () => void;
  onExport: (kind: "md" | "json" | "html") => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onOpenProjects: () => void;
  onOpenMemory: () => void;
  onOpenPlugins: () => void;
  onOpenSettings: () => void;
  /** The Atlas browser, over the whole window. */
  onOpenBrowser: () => void;
}

/** The bar above the conversation: chats, model, spend, and the thread's actions. */
export function ThreadHeader(p: ThreadHeaderProps) {
  // Below `lg` the history is a sheet from the left, the way a phone expects
  // it, and it closes once a conversation is chosen.
  const [sheet, setSheet] = React.useState(false);

  return (
    <div className="flex h-12 items-center gap-2 border-b border-border px-3 sm:px-4">
      {/* The only way back from a collapsed rail for anyone who does not know
          about Ctrl+B. */}
      <Button
        ref={p.historyToggleRef}
        variant="ghost"
        size="icon-sm"
        className="hidden shrink-0 lg:inline-flex"
        aria-expanded={!p.history.collapsed}
        aria-controls={p.history.id}
        title={p.history.collapsed ? "Show chats (Ctrl+B)" : "Hide chats (Ctrl+B)"}
        onClick={p.history.toggle}
      >
        {p.history.collapsed ? (
          <PanelLeft className="size-4" />
        ) : (
          <PanelLeftClose className="size-4" />
        )}
      </Button>
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Chats">
            <History className="size-4" />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="p-0 pt-3">
          <SheetTitle className="px-4 font-display text-lg">Chats</SheetTitle>
          <div className="min-h-0 flex-1">
            <HistoryRail
              activeId={p.activeId}
              onNew={() => {
                p.onNew();
                setSheet(false);
              }}
              onSelect={(id) => {
                p.onSelect(id);
                setSheet(false);
              }}
              onOpenProjects={p.onOpenProjects}
              onOpenMemory={p.onOpenMemory}
            />
          </div>
        </SheetContent>
      </Sheet>

      <span className="truncate text-sm font-medium">{p.modelName ?? "Select a model"}</span>
      {p.projectName && (
        <button
          onClick={p.onOpenProjects}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-2/50 px-1.5 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
        >
          <FolderGit2 className="size-3 text-action" />
          <span className="max-w-[8rem] truncate">{p.projectName}</span>
        </button>
      )}
      {p.sessionCost > 0 && (
        <span className="hidden text-2xs text-muted-foreground/70 sm:inline">
          {formatUsd(p.sessionCost)} session
        </span>
      )}
      {p.health && <TokenHealthBadge health={p.health} />}
      <div className="ml-auto flex items-center gap-1">
        {p.hasArtifact && (
          <Button variant="ghost" size="sm" onClick={p.onToggleArtifact}>
            <Code2 className="size-4" /> Artifact
          </Button>
        )}
        {p.canExport && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" title="Export">
                <Download className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => p.onExport("html")}>
                <Globe className="size-4" /> Export as a web page
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => p.onExport("md")}>
                <FileText className="size-4" /> Export Markdown
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => p.onExport("json")}>
                <Code2 className="size-4" /> Export JSON
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {/* Header rather than the composer: installing a plugin is a
            workspace-level act, not a per-turn one. */}
        <Button variant="ghost" size="icon-sm" title="Browser" onClick={p.onOpenBrowser}>
          <Compass className="size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" title="Plugins" onClick={p.onOpenPlugins}>
          <Package className="size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" title="Personalize" onClick={p.onOpenSettings}>
          <Settings2 className="size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={p.onNew} title="New chat">
          <Plus className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function TokenHealthBadge({ health }: { health: ConversationHealth }) {
  if (health.status === "ok") return null;
  const pct = Math.round(health.usage * 100);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "hidden items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs sm:inline-flex",
            health.status === "critical"
              ? "border-danger/40 text-danger"
              : "border-amber/40 text-amber",
          )}
        >
          <Activity className="size-3" />
          {pct}%
        </span>
      </TooltipTrigger>
      <TooltipContent>
        ~{(health.estimatedTokens / 1000).toFixed(0)}k /{" "}
        {(health.contextWindow / 1000).toFixed(0)}k tokens used.
        {health.status === "critical" && " Consider summarizing."}
      </TooltipContent>
    </Tooltip>
  );
}
