"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Eraser, MessageSquarePlus, Plus, RotateCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { TerminalBus } from "@/lib/terminal/bus";
import type { Terminals } from "@/lib/terminal/terminals";
import { cn } from "@/lib/utils";
import { ofTerminal, type PointedAt } from "@/lib/workbench/context";
import { TerminalScreen, type ScreenHandle } from "./screen";

const ATLAS = "atlas";

/**
 * The person's terminals, a tab each, and beside them what Atlas ran. Atlas
 * types in none of theirs. What is selected can go into the message.
 */
export function TerminalPane({
  terminals,
  atlas,
  shown,
  onPoint,
  notes,
}: {
  terminals: Terminals;
  /** What Atlas runs. */
  atlas: TerminalBus;
  shown: boolean;
  onPoint: (what: PointedAt) => void;
  /** Said over a terminal that has no shell yet, or cannot have one. */
  notes: { waiting: string; starting: string; none: string };
}) {
  const { rows, place } = React.useSyncExternalStore(terminals.subscribe, terminals.get, terminals.get);
  const [chosen, setChosen] = React.useState<string>("");
  const on = chosen === ATLAS || rows.some((r) => r.id === chosen) ? chosen : (rows[0]?.id ?? ATLAS);
  // Made when first looked at, then kept.
  const [seen, setSeen] = React.useState<ReadonlySet<string>>(() => new Set());
  React.useEffect(() => setSeen((s) => (s.has(on) ? s : new Set(s).add(on))), [on]);
  const screens = React.useRef(new Map<string, ScreenHandle>());
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [searching, setSearching] = React.useState(false);

  // The next project has terminals of its own under the same names.
  const tabs = [...rows.map((r) => ({ ...r, bus: terminals.bus(r.id) })), { id: ATLAS, name: "Atlas", state: "on" as const, bus: atlas }];
  const now = tabs.find((t) => t.id === on)!;
  const own = on !== ATLAS;

  const start = (id: string) => {
    const size = screens.current.get(id)?.size();
    if (size) void terminals.start(id, size.cols, size.rows);
  };
  // As soon as there is somewhere to run one, whichever comes last: the place or the screen.
  React.useEffect(() => {
    if (place === "ready" && own && shown) start(on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, on, shown, terminals]);

  return (
    <div className="flex h-full flex-col bg-code">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border bg-background px-1.5">
        <div role="tablist" aria-label="Terminals" className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto">
          {tabs.map((t) => (
            <div key={t.id} className={cn("group/tab flex h-7 shrink-0 items-center rounded-lg text-xs transition-colors", on === t.id ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground")}>
              <button
                type="button"
                role="tab"
                aria-selected={on === t.id}
                tabIndex={on === t.id ? 0 : -1}
                title={t.id === ATLAS ? "What Atlas ran. Nobody types here." : undefined}
                onClick={() => setChosen(t.id)}
                onKeyDown={(e) => {
                  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  const at = tabs.indexOf(t);
                  setChosen(tabs[(at + step + tabs.length) % tabs.length].id);
                  const all = e.currentTarget.closest('[role="tablist"]')!.querySelectorAll<HTMLElement>('[role="tab"]');
                  all[(at + step + tabs.length) % tabs.length].focus();
                }}
                className="h-full rounded-lg px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
              >
                {t.name}
              </button>
              {t.id !== ATLAS && rows.length > 1 && (
                <button type="button" aria-label={`Close ${t.name}`} onClick={() => terminals.close(t.id)} className="mr-1 grid size-5 place-items-center rounded text-muted-foreground hover:bg-surface-3 hover:text-foreground">
                  <X className="size-3" />
                </button>
              )}
            </div>
          ))}
        </div>
        <IconButton label="New terminal" className="size-7 [&_svg]:size-3.5" disabled={place === "none"} onClick={() => setChosen(terminals.add())}>
          <Plus />
        </IconButton>
        <span className="flex-1" />
        <IconButton label="Search" keys="Ctrl+F" className="size-7 [&_svg]:size-3.5" on={searching} onClick={() => setSearching((s) => !s)}>
          <Search />
        </IconButton>
        <IconButton label="Clear" className="size-7 [&_svg]:size-3.5" onClick={() => now.bus.clear()}>
          <Eraser />
        </IconButton>
        {own && place === "ready" && (
          <IconButton
            label="Start this terminal again"
            className="size-7 [&_svg]:size-3.5"
            onClick={() => {
              terminals.restart(on);
              start(on);
              screens.current.get(on)?.focus();
            }}
          >
            <RotateCw />
          </IconButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {tabs.map(
          (t) =>
            (seen.has(t.id) || on === t.id) && (
              <div key={t.id} role="tabpanel" aria-label={t.name} className={cn("absolute inset-0", on !== t.id && "invisible")}>
                <TerminalScreen
                  ref={(h) => void (h ? screens.current.set(t.id, h) : screens.current.delete(t.id))}
                  bus={t.bus}
                  label={t.id === ATLAS ? "What Atlas ran" : t.name}
                  visible={shown && on === t.id}
                  onInput={t.id === ATLAS ? undefined : (d, size) => terminals.input(t.id, d, size)}
                  onResize={(cols, rows) => terminals.resize(t.id, cols, rows)}
                  onReady={(size) => t.id !== ATLAS && void terminals.start(t.id, size.cols, size.rows)}
                  onSelection={(any) => setSelected((s) => (!!s[t.id] === any ? s : { ...s, [t.id]: any }))}
                  onSearch={() => setSearching(true)}
                />
              </div>
            ),
        )}
        {searching && <Find screen={() => screens.current.get(on)} onClose={() => (setSearching(false), screens.current.get(on)?.focus())} />}
        {selected[on] && !searching && (
          <Button
            size="sm"
            variant="secondary"
            className="absolute right-3 top-2 z-10 bg-popover shadow-float hover:bg-surface-2"
            // Pressing it must not take the selection away first.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const text = screens.current.get(on)?.selection() ?? "";
              if (text.trim()) onPoint(ofTerminal(crypto.randomUUID(), now.name, text));
            }}
          >
            <MessageSquarePlus /> Add to message
          </Button>
        )}
        {own && (place !== "ready" || now.state === "starting") && (
          <p role="status" className="pointer-events-none absolute inset-x-0 top-1/3 px-6 text-center text-sm text-muted-foreground">
            {place === "none" ? notes.none : place === "waiting" ? notes.waiting : notes.starting}
          </p>
        )}
        {!own && <Nothing bus={atlas} />}
      </div>
    </div>
  );
}

/** Before Atlas has run anything. */
function Nothing({ bus }: { bus: TerminalBus }) {
  const [any, setAny] = React.useState(() => !!bus.scrollback());
  React.useEffect(() => {
    setAny(!!bus.scrollback());
    return bus.subscribe(() => setAny(true), () => setAny(false));
  }, [bus]);
  return any ? null : <p className="pointer-events-none absolute inset-x-0 top-1/3 px-6 text-center text-sm text-muted-foreground">What Atlas runs shows here.</p>;
}

function Find({ screen, onClose }: { screen: () => ScreenHandle | undefined; onClose: () => void }) {
  const [text, setText] = React.useState("");
  const [none, setNone] = React.useState(false);
  const go = (what: string, back = false) => setNone(!!what && !screen()?.find(what, back));
  return (
    <div role="search" className="absolute right-3 top-2 z-10 flex items-center gap-0.5 rounded-lg border border-border-strong bg-popover p-1 shadow-float">
      <input
        autoFocus
        value={text}
        aria-label="Search in the terminal"
        placeholder="Search"
        onChange={(e) => {
          setText(e.target.value);
          go(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            screen()?.find("");
            onClose();
          } else if (e.key === "Enter") go(text, e.shiftKey);
        }}
        className="h-7 w-40 bg-transparent px-2 text-sm placeholder:text-faint focus:outline-none"
      />
      <span role="status" className="text-xs text-muted-foreground">
        {none && "Not found"}
      </span>
      <IconButton label="The one before" className="size-7 [&_svg]:size-3.5" onClick={() => go(text, true)}>
        <ChevronUp />
      </IconButton>
      <IconButton label="The next one" className="size-7 [&_svg]:size-3.5" onClick={() => go(text)}>
        <ChevronDown />
      </IconButton>
      <IconButton
        label="Close"
        className="size-7 [&_svg]:size-3.5"
        onClick={() => {
          screen()?.find("");
          onClose();
        }}
      >
        <X />
      </IconButton>
    </div>
  );
}
