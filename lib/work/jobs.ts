/**
 * Work that goes on beside an answer, by conversation: the helpers Atlas sends
 * out, the scripts it runs. Each says what it does, how long and at what cost,
 * and can be stopped by itself, without the answer it belongs to.
 */
import { create } from "zustand";

export type JobKind = "helper" | "script" | "command" | "server";
export type JobState = "running" | "done" | "failed" | "stopped";

export interface Job {
  id: string;
  kind: JobKind;
  title: string;
  state: JobState;
  startedAt: number;
  endedAt?: number;
  /** What it is doing now. */
  note?: string;
  costUsd?: number;
  /** What it printed or found out. */
  output?: string;
}

export interface JobHandle {
  /** Aborted when it is stopped, by itself or with everything else. */
  signal: AbortSignal;
  /** Somebody stopped just this. */
  stopped: () => boolean;
  update: (change: Partial<Pick<Job, "note" | "costUsd" | "output">>) => void;
  print: (text: string) => void;
  end: (state: "done" | "failed", output?: string) => void;
}

const KEEP = 20;
const MOST_OUTPUT = 20_000;
const NONE: Job[] = [];

export const useJobsStore = create<{ jobs: Record<string, Job[]> }>()(() => ({ jobs: {} }));
export const jobsOf = (key: string) => (s: { jobs: Record<string, Job[]> }) => s.jobs[key] ?? NONE;

const stops = new Map<string, () => void>();
let last = 0;

const edit = (key: string, change: (jobs: Job[]) => Job[]) => useJobsStore.setState((s) => ({ jobs: { ...s.jobs, [key]: change(s.jobs[key] ?? NONE) } }));

export function startJob(key: string, what: Pick<Job, "kind" | "title">, parent: AbortSignal): JobHandle {
  const id = `job-${++last}`;
  const own = new AbortController();
  let alone = false;
  const set = (change: Partial<Job>) => edit(key, (all) => all.map((j) => (j.id === id && j.state === "running" ? { ...j, ...change } : j)));
  const end = (state: JobState, output?: string) => {
    parent.removeEventListener("abort", withAll);
    stops.delete(id);
    set({ state, endedAt: Date.now(), note: undefined, ...(output !== undefined && { output: output.slice(-MOST_OUTPUT) }) });
  };
  const withAll = () => {
    own.abort();
    end("stopped");
  };
  edit(key, (all) => {
    const over = all.length - KEEP + 1;
    // Those that still run are never the ones to go.
    const old = new Set(over > 0 ? all.filter((j) => j.state !== "running").slice(0, over).map((j) => j.id) : []);
    return [...all.filter((j) => !old.has(j.id)), { id, ...what, state: "running", startedAt: Date.now() }];
  });
  stops.set(id, () => {
    alone = true;
    withAll();
  });
  if (parent.aborted) withAll();
  else parent.addEventListener("abort", withAll, { once: true });
  return {
    signal: own.signal,
    stopped: () => alone,
    update: set,
    print: (text) => edit(key, (all) => all.map((j) => (j.id === id && j.state === "running" ? { ...j, output: ((j.output ?? "") + text).slice(-MOST_OUTPUT) } : j))),
    end,
  };
}

export const stopJob = (id: string): void => stops.get(id)?.();

export function forgetJobs(key: string): void {
  jobsOf(key)(useJobsStore.getState()).forEach((j) => stopJob(j.id));
  useJobsStore.setState((s) => {
    const { [key]: _gone, ...jobs } = s.jobs;
    return { jobs };
  });
}

/** What Atlas is told, so it goes on without it instead of trying again. */
export const STOPPED_BY_PERSON = "The person stopped this. Do not start it again: go on without it.";

/** `work`, or a rejection the moment it is stopped, whatever `work` is waiting for. */
export function orStopped<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
