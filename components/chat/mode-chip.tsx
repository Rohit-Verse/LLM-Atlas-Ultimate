"use client";

import * as React from "react";
import { Check, ChevronDown, Hammer, MessageSquare, Sparkles, Telescope } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AgenticMode } from "@/lib/chat/agentic";
import { cn } from "@/lib/utils";

/**
 * How the next turn runs, as one choice.
 *
 * This used to be three controls in three places: an Off/Auto/Build segment,
 * a Research switch in the `+` menu with a pill to show it was on, and a pill
 * for "Always build". They are one question — what kind of turn is this — and
 * the answers exclude each other, so they are one control. Visible at every
 * width; the segment it replaces disappeared below 640px, which is where a
 * mode you did not choose is hardest to notice.
 */
export type ChatMode = "auto" | "chat" | "research" | "build";

export function chatModeOf(agenticMode: AgenticMode, research: boolean): ChatMode {
  if (research) return "research";
  return agenticMode === "off" ? "chat" : agenticMode === "always" ? "build" : "auto";
}

const MODES: {
  id: ChatMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}[] = [
  {
    id: "auto",
    label: "Auto",
    icon: Sparkles,
    description: "Answers, and builds when the request calls for it",
  },
  { id: "chat", label: "Chat", icon: MessageSquare, description: "Always just answers" },
  {
    id: "research",
    label: "Research",
    icon: Telescope,
    description: "Several searches, reconciled, with numbered citations",
  },
  {
    id: "build",
    label: "Build",
    icon: Hammer,
    description: "Workspace, plan and up to 20 tool rounds, with a spending cap",
  },
];

export function ModeChip({
  mode,
  autoBuilding,
  researchAvailable,
  onChange,
  className,
}: {
  mode: ChatMode;
  /** Auto escalated this turn to a build. */
  autoBuilding?: boolean;
  researchAvailable: boolean;
  onChange: (mode: ChatMode) => void;
  className?: string;
}) {
  const current = MODES.find((m) => m.id === mode) ?? MODES[0];
  const Icon = autoBuilding && mode === "auto" ? Hammer : current.icon;
  const loud = mode === "build" || mode === "research" || (mode === "auto" && autoBuilding);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`Mode: ${current.label}${autoBuilding && mode === "auto" ? ", building this turn" : ""}`}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors",
            loud
              ? "border-accent/40 bg-accent/10 text-accent hover:bg-accent/15"
              : "border-border bg-surface-2/40 text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          <Icon className="size-3.5" aria-hidden />
          <span>{autoBuilding && mode === "auto" ? "Auto → Build" : current.label}</span>
          <ChevronDown className="size-3 opacity-60" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-72">
        {MODES.filter((m) => m.id !== "research" || researchAvailable).map((m) => (
          <DropdownMenuItem
            key={m.id}
            onSelect={() => onChange(m.id)}
            className="items-start gap-2.5 py-2"
          >
            <m.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{m.label}</span>
              <span className="block text-2xs text-muted-foreground">{m.description}</span>
            </span>
            {m.id === mode && <Check className="mt-0.5 size-4 shrink-0 text-action" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
