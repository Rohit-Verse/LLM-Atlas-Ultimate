/* eslint-disable @typescript-eslint/no-explicit-any -- Pyodide has no types here */

/**
 * One script in a Python that is already there: its files put in place, run,
 * and whatever it wrote read back.
 *
 * The same in the worker and, where there is none, on the page. Only how
 * Python is loaded and stopped differs between them.
 *
 * What a script imports is there, whether it comes with Pyodide or from PyPI.
 * It used to be up to the model to say so, and it was told that openpyxl is
 * built in, which it is not: no Excel file ever came out of a chat.
 */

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

/** What a package is called where it is fetched from, when that is not what it is called in an import. */
const PACKAGE: Record<string, string> = {
  bs4: "beautifulsoup4",
  cv2: "opencv-python",
  dateutil: "python-dateutil",
  docx: "python-docx",
  fitz: "pymupdf",
  fpdf: "fpdf2",
  PIL: "pillow",
  pptx: "python-pptx",
  skimage: "scikit-image",
  sklearn: "scikit-learn",
  yaml: "pyyaml",
};

/** What a script needs without importing it by name. */
const UNSAID: readonly [RegExp, string][] = [
  [/\b(read_excel|to_excel|ExcelWriter|ExcelFile)\b/, "openpyxl"],
  [/\bread_excel\([^)]*\.xls\b(?!x)/, "xlrd"],
  [/\bread_html\b/, "lxml"],
  [/\bto_markdown\b/, "tabulate"],
  [/\b(read_parquet|to_parquet)\b/, "fastparquet"],
];

/** Run once in an interpreter. Its names stay out of the script's own. */
const SETUP = `
import importlib, importlib.util, os, sys, warnings

# There is no window to draw in: a figure is a picture.
os.environ["MPLBACKEND"] = "AGG"
# What packages have to say to their own authors is nothing to read here.
warnings.filterwarnings("ignore", category=DeprecationWarning)

def missing(code):
    from pyodide.code import find_imports
    out = []
    for name in find_imports(code):
        if name in sys.modules or name in sys.stdlib_module_names:
            continue
        try:
            spec = importlib.util.find_spec(name)
        except (ImportError, ValueError):
            spec = None
        if spec is None:
            out.append(name)
    return out

def fresh(cwd):
    # A module of the chat's own is read again: it may have been changed since.
    if cwd not in sys.path:
        sys.path.insert(0, cwd)
    for name, module in list(sys.modules.items()):
        if str(getattr(module, "__file__", None) or "").startswith(cwd + "/"):
            del sys.modules[name]
    importlib.invalidate_caches()

def figures():
    # plt.show() has nowhere to show anything, so what it would have shown is kept.
    import matplotlib.pyplot as plt
    def show(*args, **kwargs):
        for number in plt.get_fignums():
            n = 1
            while os.path.exists(name := "chart.png" if n == 1 else f"chart-{n}.png"):
                n += 1
            plt.figure(number).savefig(name, dpi=150, bbox_inches="tight")
        plt.close("all")
    plt.show = show
`;

const helpers = new WeakMap<object, any>();

function helpersOf(py: any): any {
  let ns = helpers.get(py);
  if (!ns) {
    ns = py.globals.get("dict")();
    py.runPython(SETUP, { globals: ns });
    helpers.set(py, ns);
  }
  return ns;
}

// ── Files ───────────────────────────────────────────────────────────────────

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

// ── Packages ────────────────────────────────────────────────────────────────

const packageFor = (name: string): string => PACKAGE[name] ?? name.replaceAll("_", "-");

/** What the script needs that comes neither with Python nor by a plain import of what Pyodide has. */
export function packagesFor(code: string, missing: readonly string[], asked: readonly string[] = []): string[] {
  return [...new Set([...asked.map((p) => PACKAGE[p] ?? p), ...missing.map(packageFor), ...UNSAID.filter(([re]) => re.test(code)).map(([, name]) => name)])];
}

/** One at a time: a name that does not exist must not cost the others. */
async function install(py: any, names: readonly string[], installed: string[], failed: string[]): Promise<void> {
  if (!names.length) return;
  await py.loadPackage("micropip");
  const micropip = py.pyimport("micropip");
  for (const name of names) {
    await micropip.install(name).then(
      () => installed.push(name),
      () => failed.push(name),
    );
  }
}

/** Something a package loads by itself, only once it is used. */
const LACKS = /(?:No module named|Missing optional dependency) '([\w-]+)/;

// ── The run ─────────────────────────────────────────────────────────────────

/** The traceback from the script on, without the frames of the machinery that runs it. */
export function tidyError(error: string): string {
  const text = error.replace(/^PythonError: /, "").trimEnd();
  const at = text.search(/^ {2}File "<exec>"/m);
  return (at > 0 && text.startsWith("Traceback") ? `Traceback (most recent call last):\n${text.slice(at)}` : text).slice(0, 6_000);
}

export async function runScript(
  py: any,
  { code, mount, install: asked = [], onChunk, aborted }: { code: string; mount: readonly ExecFile[]; install?: readonly string[]; onChunk?: (text: string) => void; aborted?: () => boolean },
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
  let error: string | undefined;
  const installed: string[] = [];
  const failed: string[] = [];
  const once = async () => {
    if (aborted?.()) throw new DOMException("Aborted", "AbortError");
    if (/\bmatplotlib\b|\bseaborn\b/.test(code)) helpersOf(py).get("figures")();
    // Only now: what loading a package has to say is not the script's output.
    py.setStdout({ batched: capture });
    py.setStderr({ batched: capture });
    try {
      const result = await py.runPythonAsync(code);
      // The last line of a script is shown when it is a value, as at a prompt.
      if (result === undefined || result === null) return;
      const shown = String(result);
      if (shown) capture(shown);
      result.destroy?.();
    } finally {
      py.setStdout();
      py.setStderr();
    }
  };
  try {
    helpersOf(py).get("fresh")(CWD);
    await py.loadPackagesFromImports(code).catch(() => {});
    const missing = helpersOf(py).get("missing")(code);
    await install(py, packagesFor(code, missing.toJs(), asked), installed, failed);
    missing.destroy();
    for (let late = 0; ; late++) {
      try {
        await once();
        break;
      } catch (e) {
        const name = late < 2 ? LACKS.exec(String(e))?.[1] : undefined;
        const wanted = name && packageFor(name);
        if (!wanted || installed.includes(wanted) || failed.includes(wanted)) throw e;
        await install(py, [wanted], installed, failed);
        if (!installed.includes(wanted)) throw e;
        output = "";
        await putInPlace(py, mount);
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    error = tidyError(String(e));
  }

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
      failed.length ? `Could not be installed: ${failed.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    installed,
  };
}
