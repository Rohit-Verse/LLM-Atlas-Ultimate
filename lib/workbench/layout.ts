/**
 * Where the panes of a workspace are.
 *
 * A layout is a tree: groups of tabbed panes, side by side or stacked, to any
 * depth. The conversation is a pane like the others, except that it is always
 * there. Everything here is a pure function from one layout to the next, so
 * opening, splitting, dragging and resizing are testable without a screen.
 *
 * `place` turns a tree into rectangles. The view draws panes from those as one
 * flat list of layers rather than nesting them, which is what lets a pane move
 * between groups without its iframe, terminal or editor being torn down.
 */

export type PaneId =
  | "thread"
  | "preview"
  | "browser"
  | "files"
  | "changes"
  | "terminal"
  | "plan"
  | "tasks"
  | "side";

export interface Group {
  kind: "group";
  id: string;
  tabs: PaneId[];
  active: PaneId;
}

export interface Split {
  kind: "split";
  id: string;
  /** "row" is side by side, "col" is stacked. */
  dir: "row" | "col";
  /** Fractions of this split, one per child, adding up to 1. */
  sizes: number[];
  children: LayoutNode[];
}

export type LayoutNode = Group | Split;

export interface Layout {
  root: LayoutNode;
  /** A pane shown over the whole workspace, or null. */
  max: PaneId | null;
}

export type Zone = "center" | "left" | "right" | "top" | "bottom";

/** The smallest share of a split a drag can leave a pane with. */
export const MIN_SHARE = 0.12;

let counter = 0;
const newId = (kind: string) => `${kind}${Date.now().toString(36)}${(counter++).toString(36)}`;

const group = (tabs: PaneId[], active: PaneId = tabs[0]): Group => ({ kind: "group", id: newId("g"), tabs, active });
const split = (dir: Split["dir"], children: LayoutNode[], sizes: number[]): Split => ({
  kind: "split",
  id: newId("s"),
  dir,
  sizes,
  children,
});

/** Only the conversation. */
export const threadOnly = (): Layout => ({ root: group(["thread"]), max: null });

export function groupsOf(layout: Layout): Group[] {
  const out: Group[] = [];
  const walk = (n: LayoutNode) => (n.kind === "group" ? void out.push(n) : n.children.forEach(walk));
  walk(layout.root);
  return out;
}

export const openPanes = (layout: Layout): PaneId[] => groupsOf(layout).flatMap((g) => g.tabs);
export const groupWith = (layout: Layout, pane: PaneId) => groupsOf(layout).find((g) => g.tabs.includes(pane));
export const isOpen = (layout: Layout, pane: PaneId) => !!groupWith(layout, pane);
/** On screen: open, the front tab of its group, and not behind a maximised pane. */
export const isShown = (layout: Layout, pane: PaneId) =>
  layout.max ? layout.max === pane : groupWith(layout, pane)?.active === pane;

/** Replace one node by id. Dropping it (null) closes the gap and collapses splits of one. */
function replace(node: LayoutNode, id: string, by: (n: LayoutNode) => LayoutNode | null): LayoutNode | null {
  if (node.id === id) return by(node);
  if (node.kind === "group") return node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  let changed = false;
  node.children.forEach((c, i) => {
    const next = replace(c, id, by);
    if (next !== c) changed = true;
    if (next) {
      children.push(next);
      sizes.push(node.sizes[i]);
    }
  });
  if (!changed) return node;
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  // A split inside a split of the same direction is one split.
  const flat: LayoutNode[] = [];
  const flatSizes: number[] = [];
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  children.forEach((c, i) => {
    const share = sizes[i] / total;
    if (c.kind === "split" && c.dir === node.dir) {
      c.children.forEach((g, j) => {
        flat.push(g);
        flatSizes.push(share * c.sizes[j]);
      });
    } else {
      flat.push(c);
      flatSizes.push(share);
    }
  });
  return { ...node, children: flat, sizes: flatSizes };
}

const withRoot = (layout: Layout, root: LayoutNode | null): Layout => ({ ...layout, root: root ?? group(["thread"]) });

export function activate(layout: Layout, pane: PaneId): Layout {
  const g = groupWith(layout, pane);
  if (!g) return layout;
  const max = layout.max && layout.max !== pane ? null : layout.max;
  if (g.active === pane && max === layout.max) return layout;
  return { ...withRoot(layout, replace(layout.root, g.id, () => ({ ...g, active: pane }))), max };
}

export function close(layout: Layout, pane: PaneId): Layout {
  const g = groupWith(layout, pane);
  if (!g || pane === "thread") return layout;
  const at = g.tabs.indexOf(pane);
  const tabs = g.tabs.filter((t) => t !== pane);
  const root = replace(layout.root, g.id, () =>
    tabs.length ? { ...g, tabs, active: g.active === pane ? tabs[Math.min(at, tabs.length - 1)] : g.active } : null,
  );
  return { ...withRoot(layout, root), max: layout.max === pane ? null : layout.max };
}

/** Put a pane into a group, or beside it. */
export function drop(layout: Layout, pane: PaneId, groupId: string, zone: Zone, share = 0.5): Layout {
  const target = groupsOf(layout).find((g) => g.id === groupId);
  if (!target) return layout;
  if (target.tabs.length === 1 && target.tabs[0] === pane) return layout;
  const from = groupWith(layout, pane);
  if (zone === "center" && from?.id === groupId) return activate(layout, pane);

  // Out of where it is, without the collapse losing the target's id.
  let root: LayoutNode = layout.root;
  if (from) {
    const tabs = from.tabs.filter((t) => t !== pane);
    root =
      replace(root, from.id, () =>
        tabs.length ? { ...from, tabs, active: from.active === pane ? tabs[0] : from.active } : null,
      ) ?? group(["thread"]);
  }
  const next = replace(root, groupId, (n) => {
    const g = n as Group;
    if (zone === "center") return { ...g, tabs: [...g.tabs, pane], active: pane };
    const fresh = group([pane]);
    const first = zone === "left" || zone === "top";
    return split(zone === "left" || zone === "right" ? "row" : "col", first ? [fresh, g] : [g, fresh], first ? [share, 1 - share] : [1 - share, share]);
  });
  return { root: tidy(next ?? root), max: null };
}

/** Merge nested splits of one direction, which `drop` can create. */
function tidy(node: LayoutNode): LayoutNode {
  if (node.kind === "group") return node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.map(tidy).forEach((c, i) => {
    if (c.kind === "split" && c.dir === node.dir) {
      c.children.forEach((g, j) => {
        children.push(g);
        sizes.push(node.sizes[i] * c.sizes[j]);
      });
    } else {
      children.push(c);
      sizes.push(node.sizes[i]);
    }
  });
  return { ...node, children, sizes };
}

/**
 * Open a pane where people expect it: beside the conversation, as a tab with
 * the panes already there. A terminal goes under them instead, since it is
 * read together with what it produced.
 */
export function open(layout: Layout, pane: PaneId, threadShare = 0.44): Layout {
  if (isOpen(layout, pane)) return activate(layout, pane);
  const others = groupsOf(layout).filter((g) => !g.tabs.includes("thread"));
  if (!others.length) {
    const g = groupWith(layout, "thread");
    return g ? drop(layout, pane, g.id, "right", 1 - threadShare) : layout;
  }
  const home = others.find((g) => !g.tabs.includes("terminal"));
  if (pane === "terminal") return drop(layout, pane, (home ?? others[0]).id, "bottom", 0.34);
  if (home) return drop(layout, pane, home.id, "center");
  return drop(layout, pane, others[0].id, "top", 0.64);
}

/** Move the border after child `index` of a split to `at`, a fraction of the split. */
export function resize(layout: Layout, splitId: string, index: number, at: number): Layout {
  const root = replace(layout.root, splitId, (n) => {
    if (n.kind !== "split" || index < 0 || index >= n.children.length - 1) return n;
    const before = n.sizes.slice(0, index).reduce((a, b) => a + b, 0);
    const pair = n.sizes[index] + n.sizes[index + 1];
    const min = Math.min(MIN_SHARE, pair / 2);
    const first = Math.min(pair - min, Math.max(min, at - before));
    const sizes = [...n.sizes];
    sizes[index] = first;
    sizes[index + 1] = pair - first;
    return { ...n, sizes };
  });
  return root === layout.root ? layout : withRoot(layout, root);
}

export const toggleMax = (layout: Layout, pane: PaneId): Layout => {
  const shown = activate(layout, pane);
  return { ...shown, max: layout.max === pane ? null : pane };
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placement {
  groups: { group: Group; rect: Rect }[];
  /** `from`/`span` are the split's own extent along its direction, to turn a pointer into a fraction. */
  borders: { split: string; index: number; dir: Split["dir"]; rect: Rect; from: number; span: number }[];
}

/** Rectangles, as fractions of the workspace. */
export function place(layout: Layout): Placement {
  const out: Placement = { groups: [], borders: [] };
  const walk = (n: LayoutNode, r: Rect) => {
    if (n.kind === "group") {
      out.groups.push({ group: n, rect: r });
      return;
    }
    const row = n.dir === "row";
    let at = 0;
    n.children.forEach((c, i) => {
      const s = n.sizes[i];
      walk(c, row ? { x: r.x + at * r.w, y: r.y, w: s * r.w, h: r.h } : { x: r.x, y: r.y + at * r.h, w: r.w, h: s * r.h });
      at += s;
      if (i < n.children.length - 1) {
        out.borders.push({
          split: n.id,
          index: i,
          dir: n.dir,
          rect: row ? { x: r.x + at * r.w, y: r.y, w: 0, h: r.h } : { x: r.x, y: r.y + at * r.h, w: r.w, h: 0 },
          from: row ? r.x : r.y,
          span: row ? r.w : r.h,
        });
      }
    });
  };
  walk(layout.root, { x: 0, y: 0, w: 1, h: 1 });
  return out;
}

/**
 * A stored layout, made safe to use: unknown panes dropped, each pane once,
 * sizes adding up, the conversation present. Null when nothing usable is left.
 */
export function restore(value: unknown, allowed: readonly PaneId[]): Layout | null {
  const seen = new Set<PaneId>();
  const node = (v: unknown, depth: number): LayoutNode | null => {
    if (!v || typeof v !== "object" || depth > 6) return null;
    const n = v as Partial<Group> & Partial<Split>;
    if (n.kind === "group" && Array.isArray(n.tabs)) {
      const tabs = n.tabs.filter((t) => allowed.includes(t) && !seen.has(t) && !!seen.add(t));
      return tabs.length ? group(tabs, tabs.includes(n.active as PaneId) ? (n.active as PaneId) : tabs[0]) : null;
    }
    if (n.kind === "split" && Array.isArray(n.children) && (n.dir === "row" || n.dir === "col")) {
      const children: LayoutNode[] = [];
      const sizes: number[] = [];
      n.children.forEach((c, i) => {
        const child = node(c, depth + 1);
        if (!child) return;
        children.push(child);
        const s = Number(n.sizes?.[i]);
        sizes.push(Number.isFinite(s) && s > 0 ? s : 1 / n.children!.length);
      });
      if (!children.length) return null;
      if (children.length === 1) return children[0];
      const total = sizes.reduce((a, b) => a + b, 0);
      return split(n.dir, children, sizes.map((s) => s / total));
    }
    return null;
  };
  const root = node((value as Layout | null)?.root, 0);
  if (!root || !seen.has("thread")) return null;
  return { root: tidy(root), max: null };
}
