"use client";

/** The one place where Atlas is set up. Opened over any page, on the part that is wanted. */

import * as React from "react";
import dynamic from "next/dynamic";
import { Blocks, Brain, Command, Gauge, KeyRound, Laptop, Mic, Settings, Sparkles, SquareTerminal, X, type LucideIcon } from "lucide-react";
import { Skeletons } from "@/components/settings/parts";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { usePanels, type SettingsSection } from "@/lib/store/panels-store";
import { cn } from "@/lib/utils";

const lazy = (load: () => Promise<React.ComponentType>) => dynamic(() => load().then((c) => ({ default: c })), { ssr: false, loading: Skeletons });

export const SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon; body: React.ComponentType }[] = [
  { id: "general", label: "General", icon: Settings, body: lazy(() => import("./sections/general").then((m) => m.GeneralSection)) },
  { id: "keys", label: "Models and keys", icon: KeyRound, body: lazy(() => import("./sections/keys").then((m) => m.KeysSection)) },
  { id: "memory", label: "Memory", icon: Brain, body: lazy(() => import("./sections/memory").then((m) => m.MemorySection)) },
  { id: "skills", label: "Skills", icon: Sparkles, body: lazy(() => import("./sections/skills").then((m) => m.SkillsSection)) },
  { id: "connectors", label: "Connectors", icon: Blocks, body: lazy(() => import("./sections/connectors").then((m) => m.ConnectorsSection)) },
  { id: "code", label: "Code", icon: SquareTerminal, body: lazy(() => import("./sections/code").then((m) => m.CodeSection)) },
  { id: "computer", label: "Your computer", icon: Laptop, body: lazy(() => import("./sections/computer").then((m) => m.ComputerSection)) },
  { id: "voice", label: "Voice", icon: Mic, body: lazy(() => import("./sections/voice").then((m) => m.VoiceSection)) },
  { id: "shortcuts", label: "Shortcuts", icon: Command, body: lazy(() => import("./sections/shortcuts").then((m) => m.ShortcutsSection)) },
  { id: "plan", label: "Plan and usage", icon: Gauge, body: lazy(() => import("./sections/plan").then((m) => m.PlanSection)) },
];

export function SettingsWindow() {
  const open = usePanels((s) => s.settings);
  const show = usePanels((s) => s.openSettings);
  const close = usePanels((s) => s.closeSettings);
  // What was shown stays while the window closes.
  const last = React.useRef<SettingsSection>("general");
  if (open) last.current = open;
  const section = SECTIONS.find((s) => s.id === last.current)!;
  const Body = section.body;

  const tabs = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    // On a phone the list is a line that can be wider than the screen.
    tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [open]);

  const move = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length;
    show(SECTIONS[next].id);
    (tabs.current?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && close()}>
      <DialogContent hideClose className="flex h-[min(40rem,88dvh)] max-w-[52rem] flex-col gap-0 overflow-hidden p-0 max-sm:h-dvh sm:flex-row">
        <div className="shrink-0 border-b border-border sm:w-52 sm:overflow-y-auto sm:border-b-0 sm:border-r sm:p-2.5">
          <DialogTitle className="hidden px-2.5 pb-3 pt-1.5 text-body font-medium sm:block">Settings</DialogTitle>
          <DialogDescription className="sr-only">Kept in this browser. What you change is in use at once.</DialogDescription>
          <div ref={tabs} role="tablist" aria-label="Settings" onKeyDown={move} className="flex gap-0.5 overflow-x-auto p-2 sm:flex-col sm:overflow-visible sm:p-0">
            {SECTIONS.map((s) => {
              const on = s === section;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls="settings-part"
                  tabIndex={on ? 0 : -1}
                  onClick={() => show(s.id)}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                    on ? "bg-surface-2 text-foreground" : "text-soft hover:bg-surface-2/60 hover:text-foreground",
                  )}
                >
                  <s.icon className="size-4 shrink-0" aria-hidden />
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-4 pb-1 pl-6 pr-3 pt-3.5">
            <h2 className="text-lg font-medium">{section.label}</h2>
            <DialogClose asChild>
              <span>
                <IconButton label="Close" onClick={close}>
                  <X />
                </IconButton>
              </span>
            </DialogClose>
          </div>
          {/* A new part starts at its top. */}
          <div key={section.id} id="settings-part" role="tabpanel" aria-label={section.label} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-8 pt-2">
            <Body />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
