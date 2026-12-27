/* eslint-disable @typescript-eslint/no-explicit-any -- Pyodide has no types here */

/**
 * Run a script in a Python that is already there.
 *
 * What it imports is there, whether it comes with Pyodide or from PyPI. It used
 * to be up to the model to say so, and it was told that openpyxl is built in,
 * which it is not: no Excel file ever came out of a chat.
 *
 * Shared by Chat (`lib/chat/exec/script.ts`) and Code (`lib/code/pyodide.ts`),
 * which differ in where the files come from and go to.
 */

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

/** What a script asks after by name to see whether it is there. It is, as soon as it is imported. */
const ASKED_AFTER = new Set([...Object.keys(PACKAGE), "lxml", "matplotlib", "networkx", "numpy", "openpyxl", "pandas", "plotly", "pypdf", "reportlab", "requests", "scipy", "seaborn", "statsmodels", "sympy", "tabulate", "xlsxwriter"]);

/**
 * All that a script imports, also where no import says so: by name, and in a
 * file of the project it runs. A model that looks first whether pandas is there
 * was told that it is not, and set out to install it by hand.
 */
export function withHiddenImports(code: string, read: (path: string) => string | null = () => null): string {
  const more: string[] = [];
  if (/\b(import_module|__import__|find_spec)\b/.test(code)) {
    for (const [, , name] of code.matchAll(/(["'])([A-Za-z_]\w*)\1/g)) if (ASKED_AFTER.has(name)) more.push(`import ${name}`);
  }
  for (const [, , path] of code.matchAll(/\b(?:run_path|open)\(\s*(["'])([^"']+\.py)\1/g)) more.push(read(path) ?? "");
  return more.length ? [code, ...more].join("\n") : code;
}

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
    # Of openpyxl.styles, openpyxl is what can be missing.
    for name in dict.fromkeys(n.partition(".")[0] for n in find_imports(code)):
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

async def install(name):
    import micropip
    from importlib import metadata
    # ssl is a package of its own here. What was loaded before it has to look again.
    for module, what in (("http.client", "HTTPSConnection"), ("urllib.request", "HTTPSHandler")):
        if module in sys.modules and not hasattr(sys.modules[module], what):
            importlib.reload(sys.modules[module])
    try:
        await micropip.install(name)
        return
    except Exception as e:
        # Only for a clash of versions, not for a name that does not exist.
        if ">" not in str(e) and "<" not in str(e) and "==" not in str(e):
            raise
    # The newest release wants a newer version of something that is compiled
    # and therefore stays as it is. It gets along with the one that is here.
    import re
    await micropip.install(name, deps=False)
    importlib.invalidate_caches()
    for need in metadata.requires(name) or []:
        if "extra ==" in need:
            continue
        part = re.match(r"[\\w.-]+", need).group(0)
        try:
            metadata.version(part)
        except metadata.PackageNotFoundError:
            try:
                await micropip.install(part)
            except Exception:
                pass

def lettering(folder):
    # What a PDF is lettered in by itself knows no ₹, no arrows and no Greek.
    from reportlab.lib.fonts import addMapping
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    names = ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"]
    for name, file in zip(names, ["Regular", "Bold", "Italic", "BoldItalic"]):
        pdfmetrics.registerFont(TTFont(name, f"{folder}/Inter-{file}.ttf"))
    for i, name in enumerate(names):
        addMapping("Helvetica", i % 2, i // 2, name)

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

const LETTERS = "/usr/share/fonts/atlas";
const lettered = new WeakSet<object>();

/** Our own fonts, where a PDF is made. Without them it is made all the same. */
async function lettering(py: any): Promise<void> {
  if (lettered.has(py)) return;
  try {
    py.FS.mkdirTree(LETTERS);
    await Promise.all(
      ["Regular", "Bold", "Italic", "BoldItalic"].map(async (f) => {
        const res = await fetch(new URL(`/fonts/pdf/Inter-${f}.ttf`, globalThis.location.origin));
        if (!res.ok) throw new Error(String(res.status));
        py.FS.writeFile(`${LETTERS}/Inter-${f}.ttf`, new Uint8Array(await res.arrayBuffer()));
      }),
    );
    helpersOf(py).get("lettering")(LETTERS);
    lettered.add(py);
  } catch {
    /* Helvetica as it comes */
  }
}

const packageFor = (name: string): string => PACKAGE[name] ?? name.replaceAll("_", "-");

/** What the script needs that comes neither with Python nor by a plain import of what Pyodide has. */
export function packagesFor(code: string, missing: readonly string[], asked: readonly string[] = []): string[] {
  return [...new Set([...asked.map((p) => PACKAGE[p] ?? p), ...missing.map(packageFor), ...UNSAID.filter(([re]) => re.test(code)).map(([, name]) => name)])];
}

/** Why a package is not there, in words that say what to do instead. */
export function whyNot(error: string): string {
  if (/pure Python 3 wheel/.test(error)) return "it has compiled parts that do not exist for the browser";
  if (/fetch metadata|No known package|404/i.test(error)) return "PyPI has no package of that name";
  if (/Failed to fetch|NetworkError|ERR_/i.test(error)) return "PyPI could not be reached";
  return (error.trim().split("\n").at(-1) ?? "").replace(/^\w*(Error|Exception): /, "").slice(0, 200) || "the installation failed";
}

/** What was tried, and what became of it. */
interface Attempts {
  installed: string[];
  failed: Map<string, string>;
}

/** One at a time: a name that does not exist must not cost the others. */
async function install(py: any, names: readonly string[], { installed, failed }: Attempts): Promise<void> {
  if (!names.length) return;
  // Much of PyPI asks for ssl on import, even what never goes near a network.
  await py.loadPackage(["micropip", "ssl"]);
  for (const name of names) {
    await helpersOf(py)
      .get("install")(name)
      .then(
        () => installed.push(name),
        (e: unknown) => failed.set(name, whyNot(String(e))),
      );
  }
}

/** Something a package loads by itself, only once it is used. */
const LACKS = /(?:No module named|Missing optional dependency) '([\w-]+)/;

/** The traceback from the script on, without the frames of the machinery that runs it. */
export function tidyError(error: string): string {
  const text = error.replace(/^PythonError: /, "").trimEnd();
  const at = text.search(/^ {2}File "<exec>"/m);
  return (at > 0 && text.startsWith("Traceback") ? `Traceback (most recent call last):\n${text.slice(at)}` : text).slice(0, 6_000);
}

export interface Execution {
  error?: string;
  installed: string[];
  /** What could not be installed and why, as a sentence. Empty when nothing was missing. */
  lacking: string;
}

const lackingNote = (failed: ReadonlyMap<string, string>): string => (failed.size ? `Could not be installed: ${[...failed].map(([name, why]) => `${name} (${why})`).join(", ")}.` : "");

export async function execute(
  py: any,
  o: {
    code: string;
    /** Where the script runs, and where its own modules are. */
    cwd: string;
    /** Asked for by name, besides what is imported. */
    asked?: readonly string[];
    print: (line: string) => void;
    /** Everything as it was before the script: it is run again, with something that was missing. */
    again?: () => Promise<unknown>;
    aborted?: () => boolean;
  },
): Promise<Execution> {
  const tried: Attempts = { installed: [], failed: new Map() };
  const once = async () => {
    if (o.aborted?.()) throw new DOMException("Aborted", "AbortError");
    if (/\bmatplotlib\b|\bseaborn\b/.test(o.code)) helpersOf(py).get("figures")();
    // Only now: what loading a package has to say is not the script's output.
    py.setStdout({ batched: o.print });
    py.setStderr({ batched: o.print });
    try {
      const result = await py.runPythonAsync(o.code);
      // The last line of a script is shown when it is a value, as at a prompt.
      if (result === undefined || result === null) return;
      const shown = String(result);
      if (shown) o.print(shown);
      result.destroy?.();
    } finally {
      py.setStdout();
      py.setStderr();
    }
  };
  try {
    helpersOf(py).get("fresh")(o.cwd);
    const all = withHiddenImports(o.code, (path) => {
      try {
        return py.FS.readFile(path.startsWith("/") ? path : `${o.cwd}/${path}`, { encoding: "utf8" });
      } catch {
        return null;
      }
    });
    await py.loadPackagesFromImports(all).catch(() => {});
    const missing = helpersOf(py).get("missing")(all);
    await install(py, packagesFor(all, missing.toJs(), o.asked), tried);
    missing.destroy();
    if (/\breportlab\b/.test(all)) await lettering(py);
    for (let late = 0; ; late++) {
      try {
        await once();
        return { installed: tried.installed, lacking: lackingNote(tried.failed) };
      } catch (e) {
        const name = late < 2 ? LACKS.exec(String(e))?.[1] : undefined;
        const wanted = name && packageFor(name);
        if (!wanted || tried.installed.includes(wanted) || tried.failed.has(wanted)) throw e;
        await install(py, [wanted], tried);
        if (!tried.installed.includes(wanted)) throw e;
        await o.again?.();
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return { error: tidyError(String(e)), installed: tried.installed, lacking: lackingNote(tried.failed) };
  }
}
