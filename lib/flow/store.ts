/**
 * The flow on the page and its run. Both live here and not on the page, so a
 * run goes on while something else is open, and its results are still there later.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { notify, publishActivity } from "@/lib/workbench/activity";
import { after, EXAMPLES, type Flow } from "./graph";
import { runFlow, type Results, type Work } from "./run";
import { followOtherWindows } from "@/lib/store/other-windows";

export interface SavedFlow {
  id: string;
  name: string;
  flow: Flow;
}

interface FlowState {
  name: string;
  flow: Flow;
  results: Results;
  running: boolean;
  saved: SavedFlow[];
  edit: (fn: (f: Flow) => Flow) => void;
  /** Another flow in place of this one. Not while one runs. */
  open: (name: string, flow: Flow) => void;
  save: (name: string) => void;
  drop: (id: string) => void;
  /** All of it, or one step and what depends on it. */
  start: (headers: Record<string, string>, from?: string, work?: Work) => Promise<void>;
  stop: () => void;
}

let abort: AbortController | null = null;
const HREF = "/flow";

export const useFlow = create<FlowState>()(
  persist(
    (set, get) => ({
      name: EXAMPLES[0].name,
      flow: EXAMPLES[0].flow,
      results: {},
      running: false,
      saved: [],

      edit: (fn) => !get().running && set((s) => ({ flow: fn(s.flow) })),
      open: (name, flow) => !get().running && set({ name, flow, results: {} }),
      save: (name) =>
        set((s) => ({ name, saved: [{ id: `f${Date.now().toString(36)}`, name, flow: s.flow }, ...s.saved.filter((x) => x.name !== name)] })),
      drop: (id) => set((s) => ({ saved: s.saved.filter((x) => x.id !== id) })),

      async start(headers, from, work) {
        if (get().running) return;
        const { flow, name, results } = get();
        const again = from ? after(flow, from).add(from) : null;
        const kept = again ? Object.fromEntries(Object.entries(results).filter(([id, r]) => !again.has(id) && r.status === "done")) : {};
        const ctrl = (abort = new AbortController());
        set({ running: true, results: kept });
        const say = () => {
          const on = flow.steps.filter((s) => get().results[s.id]?.status === "running");
          publishActivity("flow", [{ id: "flow", title: name, note: on.length === 1 ? `${on[0].title} is working` : on.length ? `${on.length} steps are working` : "Starting", href: HREF }]);
        };
        say();
        try {
          const real = work ?? (await import("./work")).workWith(headers);
          await runFlow(flow, {
            work: real,
            signal: ctrl.signal,
            kept,
            onChange: (id, r) => {
              const before = get().results[id]?.status;
              set((s) => ({ results: { ...s.results, [id]: r } }));
              if (before !== r.status) say();
            },
          });
        } catch (e) {
          // The engine itself did not load: nothing ran, and the first step says why.
          const first = flow.steps.find((s) => s.kind !== "question");
          if (first) set((s) => ({ results: { ...s.results, [first.id]: { status: "failed", text: "", parts: [], error: (e as Error).message } } }));
        } finally {
          set({ running: false });
          publishActivity("flow", []);
          if (!ctrl.signal.aborted && typeof location !== "undefined" && location.pathname !== HREF) {
            const bad = Object.values(get().results).some((r) => r.status === "failed");
            notify(bad ? { text: `“${name}” did not finish`, tone: "error", href: HREF } : { text: `“${name}” is ready`, tone: "success", href: HREF });
          }
        }
      },
      stop: () => abort?.abort(),
    }),
    {
      name: "atlas-flow",
      version: 1,
      // What was still going when the page closed did not finish. The steps on the way there are for looking at now.
      partialize: (s) => ({
        name: s.name,
        flow: s.flow,
        saved: s.saved,
        results: Object.fromEntries(
          Object.entries(s.results).map(([id, r]) => [id, { ...r, parts: [], note: undefined, status: r.status === "running" || r.status === "waiting" ? ("stopped" as const) : r.status }]),
        ),
      }),
    },
  ),
);

followOtherWindows(useFlow, { only: ["saved"] });
