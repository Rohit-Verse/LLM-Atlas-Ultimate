/* eslint-disable @typescript-eslint/no-explicit-any -- Pyodide has no types here */

/**
 * One script of a chat: its files put in place, run, and whatever it wrote
 * read back.
 *
 * The same in the worker and, where there is none, on the page. Only how
 * Python is loaded and stopped differs between them.
 */

import { execute } from "@/lib/python/execute";
import { describeSkipped, diffMount, hashContent, isBinaryPath, planExport, type MountEntry } from "./mount";
import type { ExecFile, PythonRun } from "./runtime";

/**
 * Where the files are. Not `/home/pyodide`: on the page, Atlas Code keeps its
 * project there, and this directory is emptied before every run.
 */
export const CWD = "/atlas-chat";

const MAX_OUTPUT = 24_000;
/** What may be attached to a message fits. */
export const MAX_MOUNT_FILE_BYTES = 32 * 1024 * 1024;
/** Longer than this, a text is known by its size and time and not read through twice. */
const READ_THROUGH = 1024 * 1024;

/** The working directory as a listing. */
export function readTree(py: any, dir = CWD, base = ""): MountEntry[] {
  const out: MountEntry[] = [];
  let names: string[];
  try {
    names = py.FS.readdir(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    // Hidden files are the machinery of packages.
    if (name.startsWith(".") || name === "__pycache__") continue;
    const full = `${dir}/${name}`;
    const path = base + name;
    try {
      const stat: { mode: number; size: number; mtime?: Date | number } = py.FS.stat(full);
      if (py.FS.isDir(stat.mode)) {
        out.push(...readTree(py, full, `${path}/`));
      } else if (isBinaryPath(path) || stat.size > READ_THROUGH) {
        out.push({ path, size: stat.size, hash: `b:${stat.size}:${Number(stat.mtime ?? 0)}` });
      } else {
        const text = py.FS.readFile(full, { encoding: "utf8" }) as string;
        out.push({ path, text, size: stat.size, hash: hashContent(text) });
      }
    } catch {
      /* gone, or not to be read */
    }
  }
  return out;
}

async function putInPlace(py: any, mount: readonly ExecFile[]): Promise<string[]> {
  for (const { path } of readTree(py)) {
    try {
      py.FS.unlink(`${CWD}/${path}`);
    } catch {
      /* it is written over */
    }
  }
  const tooLarge: string[] = [];
  for (const f of mount) {
    if ((f.blob?.size ?? f.bytes?.byteLength ?? f.text?.length ?? 0) > MAX_MOUNT_FILE_BYTES) {
      tooLarge.push(f.path);
      continue;
    }
    try {
      const full = `${CWD}/${f.path}`;
      py.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
      py.FS.writeFile(full, f.blob ? new Uint8Array(await f.blob.arrayBuffer()) : (f.bytes ?? f.text ?? ""));
    } catch {
      /* not there, and the script says so */
    }
  }
  return tooLarge;
}

// ── The run ─────────────────────────────────────────────────────────────────

export async function runScript(
  py: any,
  { code, mount, install: asked, onChunk, aborted }: { code: string; mount: readonly ExecFile[]; install?: readonly string[]; onChunk?: (text: string) => void; aborted?: () => boolean },
): Promise<PythonRun> {
  py.FS.mkdirTree(CWD);
  py.FS.chdir(CWD);
  const tooLarge = await putInPlace(py, mount);
  const before = readTree(py);

  let output = "";
  const capture = (line: string) => {
    if (output.length >= MAX_OUTPUT) return;
    output += `${line}\n`;
    onChunk?.(`${line}\n`);
  };
  const { error, installed, lacking } = await execute(py, {
    code,
    cwd: CWD,
    asked,
    print: capture,
    aborted,
    again: () => {
      output = "";
      return putInPlace(py, mount);
    },
  });

  const after = readTree(py);
  const { created, modified } = diffMount(before, after);
  const plan = planExport([...created, ...modified], after);
  const files = plan.paths.flatMap((path): ExecFile[] => {
    try {
      return [isBinaryPath(path) ? { path, bytes: py.FS.readFile(`${CWD}/${path}`) as Uint8Array } : { path, text: py.FS.readFile(`${CWD}/${path}`, { encoding: "utf8" }) as string }];
    } catch {
      return [];
    }
  });

  return {
    output: output.slice(0, MAX_OUTPUT),
    error,
    files,
    skippedNote: [
      describeSkipped(plan.skipped),
      tooLarge.length ? `Too large to be opened here: ${tooLarge.join(", ")}.` : "",
      lacking,
    ]
      .filter(Boolean)
      .join(" "),
    installed,
  };
}
