/**
 * Parse an office file in a worker, falling back to the main thread.
 *
 * One worker, created on first use and kept: parsing comes in bursts (a dropped
 * batch), and paying the worker's start-up for each file would cost more than
 * it saves. A worker that cannot be constructed — a bundler or CSP refusing it —
 * leaves the old behaviour rather than none.
 */
import { parseBuffer, type OffThreadKind } from "./parse-core";

const TIMEOUT_MS = 60_000;

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();

function spawn(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./worker/parse.worker.ts", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<{ id: number; text?: string; error?: string }>) => {
    const job = waiting.get(e.data.id);
    if (!job) return;
    waiting.delete(e.data.id);
    if (e.data.error !== undefined) job.reject(new Error(e.data.error));
    else job.resolve(e.data.text ?? "");
  };
  worker.onerror = () => {
    // A worker that dies takes its jobs with it; they are retried on the main
    // thread by the caller, and later files skip the worker entirely.
    broken = true;
    worker?.terminate();
    worker = null;
    for (const [, job] of waiting) job.reject(new Error("worker failed"));
    waiting.clear();
  };
  return worker;
}

export async function parseOffThread(kind: OffThreadKind, buffer: ArrayBuffer): Promise<string> {
  const w = spawn();
  if (!w) return parseBuffer(kind, buffer);
  const id = ++seq;
  // A copy is transferred, so a fallback still has the original to read.
  const copy = buffer.slice(0);
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error("timed out"));
      }, TIMEOUT_MS);
      waiting.set(id, {
        resolve: (t) => {
          clearTimeout(timer);
          resolve(t);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      w.postMessage({ id, kind, buffer: copy }, [copy]);
    });
  } catch (e) {
    // The file itself was unreadable: say so. The worker failing is not the
    // file's fault, so that case runs again here.
    if ((e as Error).message === "worker failed") return parseBuffer(kind, buffer);
    throw e;
  }
}
