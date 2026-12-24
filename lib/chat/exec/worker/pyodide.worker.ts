/// <reference lib="webworker" />

/**
 * Python, off the main thread.
 *
 * The reason this file exists is Stop. `runPythonAsync` is synchronous WASM, so
 * on the main thread an abort signal is checked once and then the thread is gone
 * until the script finishes — pressing Stop during `while True:` did nothing, and
 * a thirty-second pandas job froze the composer, the elapsed clock and the
 * streaming flush along with it. Pyodide's own interrupt needs `SharedArrayBuffer`,
 * which needs cross-origin isolation, which `lib/chat/exec/runtime.ts` rules out
 * in writing because COEP on `/chat` is inherited by every artifact iframe. That
 * leaves `worker.terminate()` as the only mechanism that can actually stop a
 * running script — and terminate needs a worker.
 *
 * It also ends the shared-interpreter problem: `/code` keeps its main-thread
 * singleton at `/home/pyodide`, chat gets its own here, and neither can clear
 * the other's files.
 *
 * What a run is, is in `../script.ts`.
 */

import { runScript } from "../script";
import type { WorkerRequest, WorkerResponse } from "./protocol";

const PYODIDE_VERSION = "0.26.4";
const INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

declare const self: DedicatedWorkerGlobalScope & {
  loadPyodide?: (opts: { indexURL: string }) => Promise<unknown>;
  importScripts: (src: string) => void;
};

let loading: Promise<unknown> | null = null;

function loadPyodide(): Promise<unknown> {
  loading ??= (async () => {
    self.importScripts(`${INDEX_URL}pyodide.js`);
    if (!self.loadPyodide) throw new Error("Pyodide loader missing after importScripts");
    return self.loadPyodide({ indexURL: INDEX_URL });
  })().catch((e) => {
    // Not kept: one failed download must not switch Python off for good.
    loading = null;
    throw e;
  });
  return loading;
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req?.type !== "boot" && req?.type !== "run") return;
  const { runId } = req;
  try {
    const py = await loadPyodide();
    post({ type: "ready", runId });
    if (req.type === "boot") return;
    const run = await runScript(py, { ...req, onChunk: (text) => post({ type: "chunk", runId, text }) });
    post(
      { type: "done", runId, ...run },
      run.files.flatMap((f) => (f.bytes ? [f.bytes.buffer as ArrayBuffer] : [])),
    );
  } catch (err) {
    post({ type: "failed", runId, message: (err as Error).message });
  }
};

export {};
