"use client";

import * as React from "react";
import { ChevronDown, Menu, PanelLeft, PanelRight } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import type { Pane } from "@/components/workbench/workbench";
import { isShown, type PaneId } from "@/lib/workbench/layout";
import { layoutOf, onScreen, stacked, useWorkbench } from "@/lib/workbench/store";
import { useUIStore } from "@/lib/store/ui-store";
import { cn } from "@/lib/utils";

/** The bar over the work: what this is, and what can be opened beside it. */
export function Header({
  title,
  field,
  hint,
  menu,
  children,
}: {
  title: string | null;
  /** In place of the title, while it is being changed. */
  field?: React.ReactNode;
  /** Quiet, after the title: the project, the folder. */
  hint?: React.ReactNode;
  /** Items for the title's own menu. */
  menu?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const navHidden = useUIStore((s) => s.navHidden);
  const toggleNav = useUIStore((s) => s.toggleNav);
  const openDrawer = useUIStore((s) => s.setMobileNavOpen);

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 px-2">
      <IconButton label="Menu" className="size-9 lg:hidden" onClick={() => openDrawer(true)}>
        <Menu />
      </IconButton>
      {navHidden && (
        <IconButton label="Show sidebar" keys="Ctrl+B" className="hidden lg:grid" onClick={toggleNav}>
          <PanelLeft />
        </IconButton>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {field ||
          (title &&
          (menu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-8 min-w-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2"
                >
                  <span className="truncate">{title}</span>
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="truncate px-2 text-sm font-medium text-foreground">{title}</span>
          )))}
        {hint}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">{children}</div>
    </header>
  );
}

/** Opened to be typed in. The others are looked at, and the keyboard stays where it was. */
const TYPED_IN = new Set<PaneId>(["side", "terminal"]);

/** Give the keyboard to a pane that was just opened. On a phone that would bring up the keys over it. */
function handOver(layoutKey: string, id: PaneId): void {
  if (!TYPED_IN.has(id) || window.matchMedia?.("(hover: none)").matches) return;
  const from = document.activeElement;
  const until = Date.now() + 5000;
  const look = () => {
    // The first time, the pane is still being fetched. By then the person may be typing somewhere else.
    const now = document.activeElement;
    if (now !== from && now !== document.body && now !== null) return;
    const field = document.getElementById(`${layoutKey}-pane-${id}`)?.querySelector("textarea");
    if (field) field.focus({ preventScroll: true });
    else if (Date.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/**
 * The panes, as buttons. The ones used most are on the bar; the rest are in
 * the menu with them. A pane's button lights while it is on screen.
 */
export function PaneButtons({
  layoutKey,
  panes,
  primary,
}: {
  layoutKey: string;
  panes: Pane[];
  /** Shown as their own buttons on a wide screen. */
  primary: readonly PaneId[];
}) {
  const whole = useWorkbench((s) => layoutOf(s, layoutKey));
  const front = useWorkbench((s) => (s.narrow ? (s.front[layoutKey] ?? "thread") : null));
  const layout = React.useMemo(() => (front ? stacked(whole, front) : whole), [whole, front]);
  const toggle = (id: PaneId) => useWorkbench.getState().togglePane(layoutKey, id);
  const onBar = panes.filter((p) => primary.includes(p.id));
  const opened = React.useRef<PaneId | null>(null);
  return (
    <>
      {onBar.map((p) => (
        <IconButton
          key={p.id}
          label={p.title}
          keys={p.keys}
          on={isShown(layout, p.id)}
          onClick={() => toggle(p.id)}
          className={cn("relative hidden", p.badge ? "w-auto min-w-8 grid-flow-col gap-1 px-2 md:grid" : "md:grid")}
        >
          <p.icon />
          {p.badge}
        </IconButton>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Panes"
            title="Panes"
            className="grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2 data-[state=open]:text-foreground md:size-8"
          >
            <PanelRight className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60"
          onCloseAutoFocus={(e) => {
            // The menu gives the keyboard back to its button, where a space opens it again.
            const id = opened.current;
            opened.current = null;
            if (!id || !TYPED_IN.has(id)) return;
            e.preventDefault();
            handOver(layoutKey, id);
          }}
        >
          {panes.map((p) => (
            <DropdownMenuItem
              key={p.id}
              onSelect={() => {
                if (!isShown(layout, p.id)) opened.current = p.id;
                toggle(p.id);
              }}
            >
              <p.icon className={cn(isShown(layout, p.id) && "!text-action")} />
              <span className="flex-1">{p.title}</span>
              {p.badge}
              {p.keys && <span className="text-2xs text-muted-foreground">{p.keys}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Whether a key press belongs to something being typed in. */
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/** "Ctrl+Shift+B" as a test on a key event. `Ctrl` is ⌘ on a Mac. */
function matches(keys: string, e: KeyboardEvent): boolean {
  const parts = keys.toLowerCase().split("+");
  const key = parts[parts.length - 1];
  const shift = parts.includes("shift");
  if ((e.ctrlKey || e.metaKey) !== parts.includes("ctrl") || e.shiftKey !== shift || e.altKey) return false;
  if (key === "`") return e.code === "Backquote";
  if (key === ";") return e.code === "Semicolon";
  return e.key.toLowerCase() === key;
}

/**
 * Pane shortcuts, and Ctrl+B for the list. Heard before an editor or a
 * terminal hears them, since both have their own use for some of these keys.
 */
export function usePaneKeys(layoutKey: string, panes: Pane[]) {
  const latest = React.useRef({ layoutKey, panes });
  latest.current = { layoutKey, panes };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (matches("Ctrl+B", e) && !(typing(e.target) && (e.target as HTMLElement).isContentEditable)) {
        e.preventDefault();
        e.stopPropagation();
        useUIStore.getState().toggleNav();
        return;
      }
      const { layoutKey: key, panes: list } = latest.current;
      if (matches("Ctrl+\\", e)) {
        const shown = list.find((p) => isShown(onScreen(useWorkbench.getState(), key), p.id));
        if (!shown) return;
        e.preventDefault();
        useWorkbench.getState().closePane(key, shown.id);
        return;
      }
      const hit = list.find((p) => p.keys && matches(p.keys, e));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      const store = useWorkbench.getState();
      store.togglePane(key, hit.id);
      if (isShown(onScreen(useWorkbench.getState(), key), hit.id)) handOver(key, hit.id);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}
