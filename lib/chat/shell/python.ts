import type { ResolvedCommandContext } from "just-bash/browser";
import type { ExecFile, ExecRuntime } from "@/lib/chat/exec/runtime";

interface Ran {
  stdout: string;
  stderr: string;
  exitCode: number;
}
const fail = (stderr: string, exitCode = 1): Ran => ({ stdout: "", stderr: `${stderr}\n`, exitCode });
const quoted = (s: string) => JSON.stringify(s);

/**
 * What a script imports, for the interpreter to see. It gets what is missing by
 * itself, and looks for that in the code it is given, which here only opens
 * the script.
 */
function imports(source: string): string {
  const names = [...source.matchAll(/^[ \t]*(?:import|from)[ \t]+([A-Za-z_]\w*)/gm)].map((m) => m[1]).filter((n) => n !== "__future__");
  return names.length ? `if 0:\n${[...new Set(names)].map((n) => `    import ${n}`).join("\n")}\n` : "";
}

/** `python` and `pip` of Chat's terminal, on the interpreter the chat has. */
export function pythonCommand(o: { runtime: () => Promise<ExecRuntime>; home: string; /** Where a script prints while it runs, if nothing else waits for it. */ live: () => ((text: string) => void) | null }) {
  /** Every file under the home folder goes along, and what comes back is put in its place. */
  const go = async (code: string, ctx: ResolvedCommandContext, install?: string[]): Promise<Ran> => {
    const python = await o.runtime();
    if (python.kind === "unavailable") return fail("python: it could not be loaded. Check the connection and try again.");
    const mount: ExecFile[] = [];
    for (const path of ctx.fs.getAllPaths()) {
      if (path.startsWith(`${o.home}/`) && (await ctx.fs.stat(path)).isFile) mount.push({ path: path.slice(o.home.length + 1), bytes: await ctx.fs.readFileBuffer(path) });
    }
    const print = o.live();
    const run = await python.runPython(code, mount, { install, onChunk: print ?? undefined, signal: ctx.signal });
    for (const f of run.files) {
      const to = `${o.home}/${f.path}`;
      await ctx.fs.mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
      await ctx.fs.writeFile(to, f.bytes ?? f.text ?? "");
    }
    return { stdout: print ? "" : run.output, stderr: [run.error, run.skippedNote].filter(Boolean).map((l) => `${l}\n`).join(""), exitCode: run.error ? 1 : 0 };
  };

  const pip = async (args: string[], ctx: ResolvedCommandContext): Promise<Ran> => {
    const names = args.slice(1).filter((a) => !a.startsWith("-"));
    if (args[0] !== "install" || !names.length) return fail("pip: only this works here: pip install a-package", 2);
    return go(`print("Ready: " + ${quoted(names.join(", "))})`, ctx, names);
  };

  return {
    pip,
    async run(args: string[], ctx: ResolvedCommandContext): Promise<Ran> {
      const [first, ...rest] = args;
      if (first === "-V" || first === "--version") return go("import sys; print('Python', sys.version.split()[0])", ctx);
      const inside = ctx.cwd === o.home || ctx.cwd.startsWith(`${o.home}/`);
      if (!inside) return fail("python: it works on the files of this chat. Go back to them with: cd");
      const here = ctx.cwd.slice(o.home.length + 1);
      // Variables and modules stay from one run to the next. The files themselves may be others by now.
      const begin = (argv: string[], from: string) =>
        `import sys as _s, os as _o; [_s.modules.pop(k) for k, m in list(_s.modules.items()) if (getattr(m, "__file__", None) or "").startswith(_o.getcwd() + "/")]; ${here ? `_o.chdir(${quoted(here)}); ` : ""}_s.argv = ${quoted(argv as never)}; _s.path[:] = [${quoted(from)}] + [p for p in _s.path if p != ${quoted(from)}]\n`;
      if (first === "-c") return rest.length ? go(begin(["-c", ...rest.slice(1)], "") + rest[0], ctx) : fail("python: -c needs some code after it", 2);
      if (first === "-m") {
        if (rest[0] === "pip") return pip(rest.slice(1), ctx);
        return rest.length ? go(`${begin(rest, "")}${imports(`import ${rest[0]}`)}import runpy; runpy.run_module(${quoted(rest[0])}, run_name="__main__", alter_sys=True)`, ctx) : fail("python: -m needs the name of a module", 2);
      }
      if (first && first !== "-") {
        if (first.startsWith("-")) return fail(`python: ${first} is not known here`, 2);
        const path = ctx.fs.resolvePath(ctx.cwd, first);
        const source = await ctx.fs.readFile(path).catch(() => null);
        if (source === null) return fail(`python: can't open file '${first}': No such file`, 2);
        const folder = first.includes("/") ? first.slice(0, first.lastIndexOf("/")) : "";
        return go(`${begin(args, folder)}${imports(source)}__file__ = ${quoted(first)}\nexec(compile(open(__file__, encoding="utf-8").read(), __file__, "exec"))`, ctx);
      }
      const typed = String(ctx.stdin ?? "");
      if (!typed.trim()) return fail('python: give it a file, or some code: python -c "print(1 + 1)"', 2);
      return go(begin([""], "") + typed, ctx);
    },
  };
}
