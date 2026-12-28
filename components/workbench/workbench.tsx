"use client";

import * as React from "react";
import { Maximize2, Minimize2, X, type LucideIcon } from "lucide-react";
import { ContextMenu } from "@/components/ui/context-menu";
import { IconButton } from "@/components/ui/icon-button";
import { useIsomorphicLayoutEffect } from "@/lib/hooks/use-media-query";
import { groupsOf, place, resize, type Group, type Layout, type PaneId, type Rect, type Zone } from "@/lib/workbench/layout";
import { layoutOf, stacked, useWorkbench } from "@/lib/workbench/store";
import { cn } from "@/lib/utils";

export interface Pane {
  id: Exclude<PaneId, "thread">;
  title: string;
  icon: LucideIcon;
  /** Stays alive while another tab covers it: a terminal, a page, an editor. */
  keep?: boolean;
  /** On its tab and its button: a count, or a dot while something runs. */
  badge?: React.ReactNode;
  /** E.g. "Ctrl+Shift+B". */
  keys?: string;
  /** `alone`: the conversation is not on screen with it. */
  body: (state: { shown: boolean; alone: boolean }) => React.ReactNode;
}

/** Only the row of tabs moves, and nothing around it. */
const intoSight = (tab: HTMLElement | null) => {
  const row = tab?.closest<HTMLElement>('[role="tablist"]');
  if (!tab || !row) return;
  const t = tab.parentElement!.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  if (t.right > r.right) row.scrollLeft += t.right - r.right;
  else if (t.left < r.left) row.scrollLeft -= r.left - t.left;
};

/** Below this the workspace is one stack of tabs: two columns would both be too thin to use. */
const SPLIT_FROM = 780;

/** Whether a pane that opens by itself would stand beside the conversation. Over it, it would hide what is being said. */
export const roomBeside = (): boolean => (document.querySelector("[data-workbench]")?.clientWidth ?? 0) >= SPLIT_FROM;

/** The plan comes up by itself. Everything else was opened to be looked at, and is not to be covered. */
const GIVES_WAY = new Set<PaneId>(["thread", "plan"]);

/** The same, for what is worth seeing but not asked for. */
export const mayComeUp = (layoutKey: string): boolean => roomBeside() && groupsOf(layoutOf(useWorkbench.getState(), layoutKey)).every((g) => GIVES_WAY.has(g.active));
const STRIP = 40;

/**
 * One order for every layer, always. A pane that changed places among its
 * siblings would be moved in the document, and moving an iframe reloads it.
 */
const LAYERS: PaneId[] = ["thread", "preview", "browser", "files", "changes", "terminal", "plan", "tasks", "side"];

/**
 * The conversation and the panes around it.
 *
 * Panes are flat layers placed over the workspace, not children of the split
 * they appear in, so dragging a terminal from one side to the other, or
 * maximising a page, never restarts it.
 */
export function Workbench({
  layoutKey,
  thread,
  threadTitle,
  threadIcon,
  panes,
}: {
  /** Whose layout this is; see `keyFor`. */
  layoutKey: string;
  thread: React.ReactNode;
  threadTitle: string;
  threadIcon: LucideIcon;
  panes: Pane[];
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  useIsomorphicLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const stored = useWorkbench((s) => layoutOf(s, layoutKey));
  const front = useWorkbench((s) => s.front[layoutKey] ?? null);
  const { closePane, showPane, dropPane, resizeAt, maximise } = useWorkbench.getState();
  const narrow = width > 0 && width < SPLIT_FROM;
  // The buttons over it and the shortcuts have to know what is in sight.
  useIsomorphicLayoutEffect(() => useWorkbench.getState().setNarrow(narrow), [narrow]);
  const known = React.useMemo(() => new Map(panes.map((p) => [p.id as PaneId, p])), [panes]);

  // While a border is dragged only this component knows; the store hears once.
  const [sizing, setSizing] = React.useState<{ split: string; index: number; at: number } | null>(null);
  const layout: Layout = React.useMemo(() => {
    if (narrow) return stacked(stored, front);
    return sizing ? resize(stored, sizing.split, sizing.index, sizing.at) : stored;
  }, [stored, front, narrow, sizing]);
  const placed = React.useMemo(() => place(layout), [layout]);

  const [drag, setDrag] = React.useState<{ pane: PaneId; x: number; y: number; over: { id: string; zone: Zone } | null } | null>(null);
  const whole: Rect = { x: 0, y: 0, w: 1, h: 1 };
  const groups = layout.max
    ? placed.groups.filter((g) => g.group.tabs.includes(layout.max!)).map((g) => ({ ...g, rect: whole }))
    : placed.groups;

  /** Which group is under the pointer, and which side of it. */
  const zoneAt = (clientX: number, clientY: number) => {
    const el = box.current;
    if (!el) return null;
    const b = el.getBoundingClientRect();
    const px = (clientX - b.left) / b.width;
    const py = (clientY - b.top) / b.height;
    const hit = groups.find(({ rect: r }) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
    if (!hit) return null;
    const rx = (px - hit.rect.x) / hit.rect.w;
    const ry = (py - hit.rect.y) / hit.rect.h;
    const edges: [Zone, number][] = [
      ["left", rx],
      ["right", 1 - rx],
      ["top", ry],
      ["bottom", 1 - ry],
    ];
    const [zone, d] = edges.reduce((a, b2) => (b2[1] < a[1] ? b2 : a));
    // Nobody wants to tab a page into the conversation by missing its edge.
    const only = hit.group.tabs.includes("thread") && hit.group.tabs.length === 1;
    return { id: hit.group.id, zone: d < 0.28 || only ? zone : ("center" as const) };
  };

  const startDrag = (e: React.PointerEvent, pane: PaneId) => {
    if (e.button !== 0 || narrow || layout.max) return;
    const from = { x: e.clientX, y: e.clientY };
    let over: { id: string; zone: Zone } | null = null;
    let moving = false;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
      moving = true;
      document.body.classList.add("atlas-dragging");
      over = zoneAt(ev.clientX, ev.clientY);
      setDrag({ pane, x: ev.clientX, y: ev.clientY, over });
    };
    const end = (ev: PointerEvent | KeyboardEvent) => {
      if (ev instanceof KeyboardEvent && ev.key !== "Escape") return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", end, true);
      document.body.classList.remove("atlas-dragging");
      setDrag(null);
      if (moving && over && ev instanceof PointerEvent && ev.type === "pointerup") dropPane(layoutKey, pane, over.id, over.zone);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", end, true);
  };

  const startResize = (e: React.PointerEvent, b: (typeof placed.borders)[number]) => {
    e.preventDefault();
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const row = b.dir === "row";
    const at = (ev: PointerEvent) =>
      ((row ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height) - b.from) / b.span;
    let last = -1;
    const cls = row ? "atlas-resizing" : "atlas-resizing-y";
    document.body.classList.add(cls);
    const move = (ev: PointerEvent) => {
      last = at(ev);
      setSizing({ split: b.split, index: b.index, at: last });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.classList.remove(cls);
      if (last >= 0) resizeAt(layoutKey, b.split, b.index, last);
      setSizing(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const title = (id: PaneId) => (id === "thread" ? threadTitle : (known.get(id)?.title ?? ""));
  const stripOf = (g: Group) => (g.tabs.length === 1 && g.tabs[0] === "thread" ? 0 : STRIP);

  return (
    <div ref={box} data-workbench className="relative h-full min-h-0 w-full overflow-hidden">
      {groups.map(({ group: g, rect: r }) => {
        const strip = stripOf(g);
        if (!strip) return null;
        return (
          <div
            key={g.id}
            className={cn("absolute z-10 flex items-center gap-0.5 bg-surface px-1.5", narrow ? "border-b border-border" : "rounded-t-2xl")}
            style={{ ...inset(r, narrow), height: strip }}
          >
            <div role="tablist" aria-label="Panes" className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
              {g.tabs.map((id) => {
                const pane = known.get(id);
                const Icon = id === "thread" ? threadIcon : pane?.icon;
                if (!Icon) return null;
                const on = g.active === id;
                const tab = (
                  <div
                    className={cn(
                      "group/tab flex h-7 shrink-0 items-center rounded-lg text-xs transition-colors",
                      on ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
                    )}
                  >
                    <button
                      type="button"
                      // With many open, the one that is shown is still in sight.
                      ref={on ? intoSight : undefined}
                      role="tab"
                      id={`${layoutKey}-tab-${id}`}
                      aria-selected={on}
                      aria-controls={`${layoutKey}-pane-${id}`}
                      tabIndex={on ? 0 : -1}
                      onPointerDown={(e) => startDrag(e, id)}
                      onClick={() => showPane(layoutKey, id)}
                      onDoubleClick={() => !narrow && maximise(layoutKey, id)}
                      onKeyDown={(e) => {
                        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                        if (!step) return;
                        e.preventDefault();
                        const next = g.tabs[(g.tabs.indexOf(id) + step + g.tabs.length) % g.tabs.length];
                        showPane(layoutKey, next);
                        document.getElementById(`${layoutKey}-tab-${next}`)?.focus();
                      }}
                      className={cn("flex h-full touch-none items-center gap-1.5 whitespace-nowrap rounded-lg pl-2", id === "thread" ? "pr-2" : "pr-1")}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden />
                      {title(id)}
                      {pane?.badge}
                    </button>
                    {id !== "thread" && (
                      <button
                        type="button"
                        aria-label={`Close ${title(id)}`}
                        onClick={() => closePane(layoutKey, id)}
                        className={cn(
                          "mr-1 grid size-5 place-items-center rounded text-muted-foreground hover:bg-surface-3 hover:text-foreground",
                          !on && "sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/tab:opacity-100",
                        )}
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </div>
                );
                if (narrow || id === "thread") return <React.Fragment key={id}>{tab}</React.Fragment>;
                // The same moves as dragging, for anyone not using a mouse.
                const beside = (zone: Zone) => () => {
                  const target = groups.find((x) => x.group.id !== g.id)?.group.id ?? g.id;
                  dropPane(layoutKey, id, g.tabs.length > 1 ? g.id : target, zone);
                };
                return (
                  <ContextMenu
                    key={id}
                    items={[
                      { label: "Move to the left", onSelect: beside("left") },
                      { label: "Move to the right", onSelect: beside("right") },
                      { label: "Move below", onSelect: beside("bottom") },
                      { label: layout.max === id ? "Restore" : "Maximise", onSelect: () => maximise(layoutKey, id), separated: true },
                      { label: "Close", onSelect: () => closePane(layoutKey, id) },
                    ]}
                  >
                    {tab}
                  </ContextMenu>
                );
              })}
            </div>
            {!narrow && g.active !== "thread" && (
              <IconButton
                label={layout.max === g.active ? "Restore" : "Maximise"}
                onClick={() => maximise(layoutKey, g.active)}
                className="size-7 [&_svg]:size-3.5"
              >
                {layout.max === g.active ? <Minimize2 /> : <Maximize2 />}
              </IconButton>
            )}
          </div>
        );
      })}

      {LAYERS.map((id) => {
        const at = groups.find((g) => g.group.tabs.includes(id));
        const pane = known.get(id);
        const opened = placed.groups.some((g) => g.group.tabs.includes(id));
        if (id !== "thread" && (!pane || !opened)) return null;
        const shown = !!at && at.group.active === id;
        // The conversation keeps its scroll and its draft whatever covers it.
        if (!shown && id !== "thread" && !pane?.keep) return null;
        const r = at?.rect ?? whole;
        const strip = at ? stripOf(at.group) : 0;
        return (
          <section
            key={id}
            id={`${layoutKey}-pane-${id}`}
            role={strip ? "tabpanel" : undefined}
            aria-label={title(id)}
            className={cn("absolute overflow-hidden", !shown && "invisible pointer-events-none", strip && !narrow && "rounded-b-2xl bg-surface")}
            style={strip ? inset(r, narrow, strip) : { left: pc(r.x), top: pc(r.y), width: pc(r.w), height: pc(r.h) }}
          >
            {id === "thread" ? thread : <PaneBody pane={pane!} shown={shown} alone={!groups.some((g) => g.group.active === "thread")} />}
          </section>
        );
      })}

      {!narrow &&
        !layout.max &&
        placed.borders.map((b) => {
          const row = b.dir === "row";
          const start = row ? b.rect.x : b.rect.y;
          return (
            <div
              key={`${b.split}:${b.index}`}
              role="separator"
              tabIndex={0}
              aria-label="Resize panes"
              aria-orientation={row ? "vertical" : "horizontal"}
              aria-valuenow={Math.round(((start - b.from) / b.span) * 100)}
              onPointerDown={(e) => startResize(e, b)}
              onDoubleClick={() => resizeAt(layoutKey, b.split, b.index, 0.5)}
              onKeyDown={(e) => {
                const back = row ? "ArrowLeft" : "ArrowUp";
                const on = row ? "ArrowRight" : "ArrowDown";
                if (e.key !== back && e.key !== on) return;
                e.preventDefault();
                const step = (e.shiftKey ? 0.08 : 0.02) * (e.key === back ? -1 : 1);
                resizeAt(layoutKey, b.split, b.index, (start - b.from) / b.span + step);
              }}
              className={cn(
                "group/bar absolute z-20 outline-none",
                row ? "w-2 -translate-x-1 cursor-col-resize" : "h-2 -translate-y-1 cursor-row-resize",
              )}
              style={row ? { left: pc(b.rect.x), top: pc(b.rect.y), height: pc(b.rect.h) } : { left: pc(b.rect.x), top: pc(b.rect.y), width: pc(b.rect.w) }}
            >
              <span
                aria-hidden
                className={cn(
                  "absolute bg-transparent transition-colors group-hover/bar:bg-action/50 group-focus-visible/bar:bg-action",
                  row ? "inset-y-0 left-1 w-0.5" : "inset-x-0 top-1 h-0.5",
                )}
              />
            </div>
          );
        })}

      {drag && (
        <>
          {drag.over && <DropMark rect={groups.find((g) => g.group.id === drag.over!.id)?.rect} zone={drag.over.zone} />}
          <div
            aria-hidden
            className="pointer-events-none fixed z-50 rounded-lg border border-border bg-popover px-2.5 py-1 text-xs text-foreground shadow-float"
            style={{ left: drag.x + 10, top: drag.y + 10 }}
          >
            {title(drag.pane)}
          </div>
        </>
      )}
    </div>
  );
}

const pc = (f: number) => `${(f * 100).toFixed(4)}%`;

/** A pane is a sheet of its own, with the page showing between two of them. On a phone it is the whole screen. */
function inset(r: Rect, narrow: boolean, strip = 0): React.CSSProperties {
  const gap = (atEdge: boolean, edge: number) => (narrow ? 0 : atEdge ? edge : 4);
  const left = gap(r.x < 0.001, 12);
  const right = gap(r.x + r.w > 0.999, 12);
  const top = gap(r.y < 0.001, 0) + strip;
  const bottom = gap(r.y + r.h > 0.999, 12);
  return { left: `calc(${pc(r.x)} + ${left}px)`, width: `calc(${pc(r.w)} - ${left + right}px)`, top: `calc(${pc(r.y)} + ${top}px)`, height: `calc(${pc(r.h)} - ${top + bottom}px)` };
}

/** Only when the pane itself changed or came forward: a dragged border re-renders none of them. */
const PaneBody = React.memo(function PaneBody({ pane, shown, alone }: { pane: Pane; shown: boolean; alone: boolean }) {
  return <>{pane.body({ shown, alone })}</>;
});

function DropMark({ rect, zone }: { rect?: Rect; zone: Zone }) {
  if (!rect) return null;
  const r = { ...rect };
  if (zone === "left" || zone === "right") {
    r.w /= 2;
    if (zone === "right") r.x += r.w;
  } else if (zone === "top" || zone === "bottom") {
    r.h /= 2;
    if (zone === "bottom") r.y += r.h;
  }
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-40 p-1.5"
      style={{ left: pc(r.x), top: pc(r.y), width: pc(r.w), height: pc(r.h) }}
    >
      <div className="size-full rounded-xl border-2 border-action/60 bg-action/10" />
    </div>
  );
}
