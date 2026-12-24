"use client";

/**
 * Python on the page itself, for where no worker can be started.
 *
 * It uses the interpreter Atlas Code has (`lib/code/pyodide.ts`), so there is
 * one download and one instance, but not its directory. A script that never
 * ends cannot be stopped here; that is what the worker is for.
 */

import { getPyodide } from "@/lib/code/pyodide";
import { UNAVAILABLE_RUNTIME, type ExecRuntime } from "./runtime";
import { runScript } from "./script";

export function createPyodideRuntime(): ExecRuntime {
  if (typeof document === "undefined") return UNAVAILABLE_RUNTIME;
  return {
    kind: "pyodide",
    async runPython(code, mount, opts) {
      let py: unknown;
      try {
        py = await getPyodide();
      } catch {
        return UNAVAILABLE_RUNTIME.runPython(code, mount, opts);
      }
      return runScript(py, { code, mount, install: opts?.install, onChunk: opts?.onChunk, aborted: () => !!opts?.signal?.aborted });
    },
    // Shared with Atlas Code, so it stays.
    dispose() {},
  };
}
