/**
 * Problems: the file-and-line locations a failed check pointed at, so the
 * user can click from "the tests failed" to the line that failed.
 *
 * Read out of the check's own output, in the formats the common tools print:
 * TypeScript (`src/a.ts(12,5): error TS2322: …` and `src/a.ts:12:5 - error …`),
 * ESLint's stylish output (a file header, then `12:5  error  …` rows), and the
 * stack frames `lib/engine/debug.ts` already parses (Node, Vitest, Python).
 *
 * Pure.
 */

import { parseStackTrace } from "@/lib/engine/debug";
import type { Verdict } from "@/lib/engine/types";

export interface Problem {
  file: string;
  line: number;
  column?: number;
  message: string;
  /** The check that reported it. */
  source: string;
}

const MAX = 200;
/** Colour escapes, which test runners print and which would break the patterns below. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

const TSC_PAREN = /^(.+?\.[\w]+)\((\d+),(\d+)\):\s*(?:error|warning)\s*(.*)$/;
const TSC_COLON = /^(.+?\.[\w]+):(\d+):(\d+)\s+-\s+(?:error|warning)\s*(.*)$/;
const ESLINT_ROW = /^\s+(\d+):(\d+)\s+(?:error|warning)\s+(.*?)(?:\s{2,}[\w/@-]+)?$/;
const FILE_HEADER = /^(?:\/|[A-Za-z]:\\|\.{0,2}\/)?[\w@./\\-]+\.[A-Za-z]{1,5}$/;

function clean(path: string, roots: string[]): string {
  let p = path.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  for (const r of roots) if (p.startsWith(r)) p = p.slice(r.length);
  return p.replace(/^\/+/, "");
}

export function parseProblems(output: string, source: string, knownPaths: readonly string[] = []): Problem[] {
  const out: Problem[] = [];
  const seen = new Set<string>();
  const roots = ["/home/project/", "/home/pyodide/"];
  const add = (file: string, line: number, column: number | undefined, message: string) => {
    let f = clean(file, roots);
    if (!f || f.includes("node_modules") || f.startsWith("node:")) return;
    if (knownPaths.length && !knownPaths.includes(f)) {
      // An absolute path inside the runtime (its working directory is not
      // ours to know): match it to the project file it ends with.
      const hit = knownPaths
        .filter((k) => f.endsWith(`/${k}`))
        .sort((a, b) => b.length - a.length)[0];
      if (!hit) return;
      f = hit;
    }
    const key = `${f}:${line}:${message}`;
    if (seen.has(key) || out.length >= MAX) return;
    seen.add(key);
    out.push({ file: f, line, column, message: message.trim().slice(0, 300) || "Failed here", source });
  };

  let eslintFile: string | null = null;
  const lines = output.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(ANSI, "");
    let m = TSC_PAREN.exec(line) ?? TSC_COLON.exec(line);
    if (m) {
      add(m[1], Number(m[2]), Number(m[3]), m[4]);
      continue;
    }
    if (FILE_HEADER.test(line.trim())) {
      eslintFile = line.trim();
      continue;
    }
    m = ESLINT_ROW.exec(line);
    if (m && eslintFile) {
      add(eslintFile, Number(m[1]), Number(m[2]), m[3]);
      continue;
    }
    if (!line.trim()) eslintFile = null;
  }

  // Stack frames: the first workspace frame of a failure is where to look.
  const firstError = lines.map((l) => l.replace(ANSI, "")).find((l) => /Error|assert|FAIL|failed/i.test(l));
  for (const f of parseStackTrace(output).slice(0, 5)) {
    add(f.file, f.line, f.column, firstError ?? "Failed here");
  }
  return out;
}

/** The problems behind the failed checks of a turn. */
export function problemsFromVerdicts(verdicts: readonly Verdict[], knownPaths: readonly string[] = []): Problem[] {
  return verdicts.filter((v) => !v.pass).flatMap((v) => parseProblems(v.evidence, v.command, knownPaths));
}
