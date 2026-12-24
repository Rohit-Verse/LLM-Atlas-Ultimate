"use client";

/**
 * `ExecRuntime` over the Python worker.
 *
 * The whole point is `terminate()`. Nothing else can stop synchronous WASM (see
 * `worker/pyodide.worker.ts`), so Stop kills the worker and the next call boots
 * a new one. That loses the variables, which is said in the result: a model
 * that believes its table is still loaded writes the next script against
 * nothing, and it fails two rounds later as something inexplicable.
 */

import { UNAVAILABLE_RUNTIME, type ExecRuntime, type PythonRun } from "./runtime";
import { acceptsResponse, isWorkerResponse, NEW_NOTE, RESTART_NOTE, type WorkerRequest } from "./worker/protocol";

/** A download of ten megabytes, on a slow line. */
const LOADING_MS = 120_000;
/** A script that takes longer has gone wrong, or is work for another place. */
const RUNNING_MS = 300_000;

const newRunId = () => Math.random().toString(36).slice(2, 10);

const nothing = (error: string): PythonRun => ({ output: "", error, files: [], skippedNote: "", installed: [] });

/** `moved` is told when a script begins and when it ends. */
export function createWorkerRuntime(moved: () => void = () => {}): ExecRuntime {
  if (typeof Worker === "undefined") return UNAVAILABLE_RUNTIME;

  let worker: Worker | null = null;
  /** The last run was killed, and with it everything it had loaded. */
  let killed = false;
  /** A run has ended in this worker, so its variables are what a script can count on. */
  let used = false;
  /** How each script that is running is ended from outside. */
  const running = new Set<(why: string) => void>();

  const spawn = (): Worker => (worker ??= new Worker(new URL("./worker/pyodide.worker.ts", import.meta.url), { type: "module" }));
  const send = (to: Worker, msg: WorkerRequest) => to.postMessage(msg);

  const kill = () => {
    worker?.terminate();
    worker = null;
    killed = true;
    used = false;
  };

  return {
    kind: "pyodide",

    busy: () => running.size > 0,

    warm() {
      if (worker) return;
      try {
        send(spawn(), { type: "boot", runId: newRunId() });
      } catch {
        /* the run says so */
      }
    },

    async runPython(code, mount, opts) {
      let w: Worker;
      try {
        w = spawn();
      } catch {
        // Bundling or a policy can keep a worker from being constructed at all.
        return UNAVAILABLE_RUNTIME.runPython(code, mount, opts);
      }
      const runId = newRunId();
      const wasKilled = killed;
      killed = false;

      return new Promise<PythonRun>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const end = (say: () => void) => {
          running.delete(close);
          w.removeEventListener("message", onMessage);
          w.removeEventListener("error", onError);
          opts?.signal?.removeEventListener("abort", onAbort);
          clearTimeout(timer);
          say();
          moved();
        };
        const close = (why: string) => end(() => resolve(nothing(why)));
        const giveUp = (ms: number, why: string) => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            kill();
            end(() => resolve(nothing(why)));
          }, ms);
        };

        const onMessage = (e: MessageEvent) => {
          // What comes late from a run that was stopped belongs to nobody.
          if (!isWorkerResponse(e.data) || !acceptsResponse(runId, e.data)) return;
          const msg = e.data;
          if (msg.type === "ready") giveUp(RUNNING_MS, "The script ran for five minutes and was stopped. Python was restarted.");
          else if (msg.type === "chunk") opts?.onChunk?.(msg.text);
          else if (msg.type === "failed") end(() => resolve(nothing(`Python could not run this: ${msg.message}`)));
          else {
            const lost = wasKilled ? RESTART_NOTE : !used && msg.error?.includes("NameError") ? NEW_NOTE : "";
            used = true;
            end(() => resolve({ output: msg.output, error: msg.error, files: msg.files, installed: msg.installed, skippedNote: [msg.skippedNote, lost].filter(Boolean).join(" ") }));
          }
        };
        const onError = () => {
          kill();
          end(() => resolve(nothing("Python crashed and was restarted. Variables from earlier calls are gone.")));
        };
        const onAbort = () => {
          kill();
          end(() => reject(new DOMException("Aborted", "AbortError")));
        };

        running.add(close);
        w.addEventListener("message", onMessage);
        w.addEventListener("error", onError);
        opts?.signal?.addEventListener("abort", onAbort, { once: true });
        if (opts?.signal?.aborted) return onAbort();
        moved();
        giveUp(LOADING_MS, "Python did not load in time. Try again.");
        send(w, { type: "run", runId, code, mount, install: opts?.install });
      });
    },

    dispose() {
      worker?.terminate();
      worker = null;
      used = false;
      for (const close of [...running]) close("Python was closed before the script ended.");
    },
  };
}
