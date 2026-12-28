/** The questions, and the runs. A run goes on while another page is open, and is kept. */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { THINKING } from "@/lib/agent-core/thinking";
import { ask as realAsk } from "@/lib/playground/ask";
import { notify, publishActivity } from "@/lib/workbench/activity";
import { at, judge, TESTS, type Cell, type Cells, type Test } from "./tests";
import { followOtherWindows } from "@/lib/store/other-windows";

export interface BenchRun {
  id: string;
  startedAt: number;
  /** As they were: a question changed later does not change an old result. */
  tests: Test[];
  models: string[];
  cells: Cells;
}

const KEPT = 12;
/** Enough to read, and a dozen runs still fit in the browser. */
const MOST_TEXT = 4_000;

interface BenchState {
  tests: Test[];
  /** Null until somebody chooses: then it is what runs here. */
  models: string[] | null;
  runs: BenchRun[];
  /** The run being looked at. */
  shown: string | null;
  running: boolean;
  setTests: (tests: Test[]) => void;
  setModels: (models: string[]) => void;
  show: (id: string | null) => void;
  drop: (id: string) => void;
  mark: (run: string, cell: string, pass: boolean) => void;
  start: (models: string[], headers: Record<string, string>, ask?: typeof realAsk) => Promise<void>;
  /** What did not get an answer, once more. */
  again: (run: string, headers: Record<string, string>, ask?: typeof realAsk) => Promise<void>;
  stop: () => void;
}

let abort: AbortController | null = null;
const HREF = "/bench";
const EMPTY: Cell = { status: "waiting", pass: null, text: "" };

export const useBench = create<BenchState>()(
  persist(
    (set, get) => {
      const put = (run: string, key: string, cell: Cell) => set((s) => ({ runs: s.runs.map((r) => (r.id === run ? { ...r, cells: { ...r.cells, [key]: cell } } : r)) }));

      const drive = async (run: BenchRun, headers: Record<string, string>, ask: typeof realAsk) => {
        const ctrl = (abort = new AbortController());
        const open = (m: string) => run.tests.filter((t) => run.cells[at(t.id, m)]?.status !== "done");
        let left = run.models.reduce((n, m) => n + open(m).length, 0);
        const say = () => publishActivity("bench", [{ id: "bench", title: "Bench", note: left === 1 ? "One answer to go" : `${left} answers to go`, href: HREF }]);
        set({ running: true, shown: run.id });
        say();
        // The models side by side, the questions of each in turn: free models answer only so many at once.
        await Promise.all(
          run.models.map(async (m) => {
            for (const t of open(m)) {
              const key = at(t.id, m);
              if (ctrl.signal.aborted) return;
              put(run.id, key, { ...EMPTY, status: "running" });
              const a = await ask(m, { modelId: m, messages: [{ role: "user", content: t.question }], temperature: 0, maxTokens: 3_000, thinkingTokens: THINKING.step }, { headers, signal: ctrl.signal });
              if (a.status === "stopped") return put(run.id, key, EMPTY);
              const text = a.text.slice(0, MOST_TEXT);
              put(run.id, key, a.status === "failed" ? { status: "failed", pass: null, text, error: a.error } : { status: "done", pass: judge(t.check, a.text), text, ms: a.metrics.totalMs });
              left--;
              say();
              // Asking on would only fail the same way for every question.
              if (a.needsKey) return;
            }
          }),
        );
        set({ running: false });
        publishActivity("bench", []);
        if (!ctrl.signal.aborted && typeof location !== "undefined" && location.pathname !== HREF) notify({ text: "The results of Bench are ready", tone: "success", href: HREF });
      };

      return {
        tests: TESTS,
        models: null,
        runs: [],
        shown: null,
        running: false,
        setTests: (tests) => set({ tests }),
        setModels: (models) => set({ models }),
        show: (shown) => set({ shown }),
        drop: (id) => set((s) => ({ runs: s.runs.filter((r) => r.id !== id), shown: s.shown === id ? null : s.shown })),
        mark: (run, key, pass) => {
          const cell = get().runs.find((r) => r.id === run)?.cells[key];
          if (cell) put(run, key, { ...cell, pass });
        },
        async start(models, headers, ask = realAsk) {
          const { running, tests } = get();
          if (running || !models.length || !tests.length) return;
          const run: BenchRun = { id: `b${Date.now().toString(36)}`, startedAt: Date.now(), tests, models, cells: {} };
          set((s) => ({ runs: [run, ...s.runs].slice(0, KEPT) }));
          await drive(run, headers, ask);
        },
        async again(id, headers, ask = realAsk) {
          const run = get().runs.find((r) => r.id === id);
          if (run && !get().running) await drive(run, headers, ask);
        },
        stop: () => abort?.abort(),
      };
    },
    {
      name: "atlas-bench",
      version: 1,
      partialize: ({ tests, models, runs, shown }) => ({
        tests,
        models,
        shown,
        // What was being asked when the page closed was not answered.
        runs: runs.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([, c]) => c.status === "done" || c.status === "failed")) })),
      }),
    },
  ),
);

followOtherWindows(useBench, { busy: (s) => s.running });
