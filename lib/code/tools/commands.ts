/**
 * What can be known about a shell command from its text and its output.
 *
 * Models are trained on ordinary machines, so in the browser's Node runtime
 * they reach for things that are not there: git, pip, Docker, Turbopack. The
 * failure they get back ("turbo.createProject is not supported by the wasm
 * bindings") does not say what to do instead, and a model that does not know
 * retries it. The limits are therefore enforced here, before the command runs,
 * in words that name the way forward; and the errors that still get through
 * are given the same treatment.
 *
 * Pure.
 */

import type { Workspace } from "../workspace";

export interface PackageInfo {
  scripts: Record<string, string>;
  /** Every dependency, dev or not: name → range. */
  deps: Record<string, string>;
}

export interface CommandContext {
  kind: Workspace["kind"];
  pkg?: PackageInfo | null;
}

export function parsePackage(text: string | null | undefined): PackageInfo | null {
  if (!text) return null;
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== "object") return null;
    return { scripts: p.scripts ?? {}, deps: { ...(p.dependencies ?? {}), ...(p.devDependencies ?? {}) } };
  } catch {
    return null;
  }
}

/** The commands in a line, split at `&&`, `||`, `;`, `|` and `&` outside quotes. */
export function splitCommands(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"' && i + 1 < line.length) cur += line[++i];
      else if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "\\" && i + 1 < line.length) {
      cur += c + line[++i];
      continue;
    }
    // `2>&1` and `&>` are redirections, not separators.
    if (c === "&" && (line[i - 1] === ">" || line[i + 1] === ">")) {
      cur += c;
      continue;
    }
    if (c === ";" || c === "|" || c === "&" || c === "\n") {
      if ((c === "|" || c === "&") && line[i + 1] === c) i++;
      out.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * What was meant, in what the browser's shell understands. Commands start in
 * the project's folder, and a model that cannot know that looks for it from the
 * root, where nothing of it is. Its `tail` knows `-n 20` and not `-20`.
 */
export function forSandbox(command: string): string {
  return command
    .replace(/^\s*cd\s+(["']?)(?:\/|\/?~|\/(?:workspaces?|project|app|repo|code|home\/(?:project|user))\/?)\1\s*(?:&&|;)\s*(?=\S)/, "")
    .replace(/(^|[|;&]\s*)(head|tail)\s+-(\d+)(?=\s|$)/g, "$1$2 -n $3");
}

/** The words of one simple command, quotes removed, leading `VAR=x` skipped. */
export function wordsOf(command: string): string[] {
  const words = (command.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s"']+(?:"[^"]*"|'[^']*'|[^\s"'])*/g) ?? []).map((w) =>
    w.replace(/^(['"])([\s\S]*)\1$/, "$2"),
  );
  let i = 0;
  while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || words[i] === "exec" || words[i] === "time")) i++;
  return words.slice(i);
}

/**
 * What a command ends up running: `npm run dev` is its script. One level deep
 * is enough to see `next dev` behind `npm run dev`.
 */
export function resolveScript(command: string, pkg?: PackageInfo | null): { name: string; text: string } | null {
  const [prog, a, b] = wordsOf(command);
  if (!pkg || !prog) return null;
  let name: string | undefined;
  if (/^(npm|pnpm|yarn|bun)$/.test(prog)) {
    if (a === "run" || a === "run-script") name = b;
    else if (a === "start" || a === "test" || a === "stop") name = a;
    else if (prog !== "npm" && a && !a.startsWith("-") && pkg.scripts[a]) name = a;
  }
  return name && typeof pkg.scripts[name] === "string" ? { name, text: pkg.scripts[name] } : null;
}

const NOT_HERE: { programs: RegExp; say: (program: string) => string }[] = [
  {
    programs: /^git$/,
    say: () =>
      "git does not exist in the browser runtime. Every turn already starts from a checkpoint the user can rewind to, and they can publish to GitHub from the Changes pane, so leave git out and carry on.",
  },
  {
    programs: /^(pip3?|pipx|uv|poetry|conda|pipenv)$/,
    say: (p) =>
      `${p} does not exist here. Use the run_python tool instead: what a script imports is installed by itself, so there is nothing to install.`,
  },
  {
    programs: /^(apt|apt-get|brew|yum|dnf|apk|pacman|choco|winget|snap)$/,
    say: (p) => `${p} does not exist here: system packages cannot be installed. Use an npm package that is plain JavaScript or WebAssembly.`,
  },
  {
    programs: /^(docker|docker-compose|podman|kubectl|systemctl|service)$/,
    say: (p) => `${p} does not exist here. Run the program directly with node or npm.`,
  },
  {
    programs: /^(gcc|g\+\+|clang|make|cmake|cargo|rustc|go|java|javac|mvn|gradle|dotnet|ruby|gem|bundle|php|composer|perl|swift)$/,
    say: (p) =>
      `${p} does not exist here: the browser runtime runs Node.js only. Write this in JavaScript or TypeScript, use run_python for Python, or tell the user it needs a folder on their computer (they can open one from the Code home page).`,
  },
  {
    programs: /^(psql|mysql|mongo|mongosh|mongod|redis-server|redis-cli|postgres)$/,
    say: (p) => `${p} does not exist here, and no database server can run. Use an in-process one: sql.js, PGlite (@electric-sql/pglite), or lowdb.`,
  },
  {
    programs: /^(bun|deno)$/,
    say: (p) => `${p} does not exist here. Use node and npm.`,
  },
];

/**
 * The Python of a command that is nothing but `python file.py …` or
 * `python -c "…"`, for a place that has Python but no such program.
 */
export function pythonIn(command: string, dir = ""): string | null {
  const parts = splitCommands(command);
  if (/^cd\s/.test(parts[0] ?? "") && parts.length === 2) parts.shift();
  if (parts.length !== 1) return null;
  const [program, ...words] = wordsOf(parts[0]);
  if (!/^python3?$/.test(program ?? "") || words.some((w) => /^\d?[<>]/.test(w))) return null;
  while (words[0] === "-u") words.shift();
  const [first, ...rest] = words;
  const set = `import runpy, sys\n${dir ? `import os\nos.chdir(${JSON.stringify(dir)})\n` : ""}`;
  if (first === "-c" && rest[0]) return `${set}sys.argv = ${JSON.stringify(["-c", ...rest.slice(1)])}\n${rest[0].replace(/\\(["\\$`])/g, "$1")}`;
  if (!first?.endsWith(".py")) return null;
  // Leaving with nothing to complain about is how many scripts end.
  return `${set}sys.argv = ${JSON.stringify(words)}\ntry:\n    _ = runpy.run_path(${JSON.stringify(first)}, run_name="__main__")\nexcept SystemExit as e:\n    if e.code not in (None, 0):\n        raise RuntimeError(f"it ended with exit code {e.code}") from None`;
}

function major(range: string | undefined): number | null {
  const m = /(\d+)/.exec(range ?? "");
  if (m) return Number(m[1]);
  return range && /latest|\*|canary|next/.test(range) ? Infinity : null;
}

/** `next dev` and `next build` need webpack in the browser runtime. What is wrong with this one, if anything. */
function nextProblem(command: string, pkg: PackageInfo | null | undefined, script: string | null): string | null {
  const words = wordsOf(command);
  const at = words.findIndex((w) => w === "next" || /^next@/.test(w));
  if (at < 0 || !(words[at + 1] === "dev" || words[at + 1] === "build" || (!words[at + 1] && at === words.length - 1))) return null;
  const version = major(pkg?.deps.next);
  const turbo = words.some((w) => w === "--turbopack" || w === "--turbo");
  const webpack = words.includes("--webpack");
  const modern = version != null && version >= 16;
  if (webpack || (!turbo && !modern)) return null;
  const sub = words[at + 1] ?? "dev";
  const good = modern ? `next ${sub} --webpack` : `next ${sub}`;
  return script
    ? `Turbopack cannot run in the browser runtime. Change the "${script}" script in package.json to "${good}", then run it again.`
    : `Turbopack cannot run in the browser runtime. Run "npx ${good}" instead.`;
}

/** Why a command cannot work here and what to do instead, or null when it may run. */
export function refuseCommand(command: string, ctx: CommandContext): string | null {
  if (ctx.kind !== "webcontainer") return null;
  for (const part of splitCommands(command)) {
    const words = wordsOf(part);
    const program = words[0] === "sudo" ? "sudo" : words[0];
    if (!program) continue;
    if (program === "sudo") return "There is no sudo here, and no need for it. Run the command without it.";
    for (const rule of NOT_HERE) if (rule.programs.test(program)) return rule.say(program);
    if (/^(python|python3)$/.test(program)) {
      return "Use the run_python tool for Python: it has the project's files, and what a script imports is installed by itself.";
    }
    const pnpm = [program, words[1]].find((w) => /^pnpm@/.test(w ?? ""));
    if (pnpm && (major(pnpm.slice(5)) ?? 0) >= 11) return "pnpm 11 and later cannot run here. Use npm.";
    const script = resolveScript(part, ctx.pkg);
    const problem = nextProblem(script ? `${script.text} ${words.slice(3).join(" ")}` : part, ctx.pkg, script?.name ?? null);
    if (problem) return problem;
  }
  return null;
}

const SERVER = [
  /\b(vite|astro|nuxi?|nuxt|remix|gatsby|webpack-dev-server|parcel|http-server|serve|live-server|nodemon|json-server|storybook)\b(?!.*\b(build|test|check|lint|--version|-v)\b)/,
  /\bnext\s+(dev|start)\b/,
  /\bng\s+serve\b/,
  /\breact-scripts\s+start\b/,
  /\b(tsc|vitest|jest|rollup|esbuild|tsup|tailwindcss)\b.*\s(--watch|-w)\b/,
];

/** Whether a command is one that stays up: a dev server or a watcher. */
export function staysUp(command: string, pkg?: PackageInfo | null): boolean {
  const last = splitCommands(command).pop() ?? "";
  const text = resolveScript(last, pkg)?.text ?? last;
  return SERVER.some((re) => re.test(text));
}

const PROMPT = [
  /\?\s*(›|»|:|\(.*\)|\[.*\])?\s*$/,
  /\((y|yes)\/(n|no)\)\s*:?\s*$/i,
  /\[(y|yes)\/(n|no)\]\s*:?\s*$/i,
  /\(y\)\s*$/i,
  /(password|passphrase|username|email|name)\s*:\s*$/i,
  /press (any key|enter|return)/i,
  /(use arrow keys|space to select|to submit)/i,
];

/** The question a command's output ends on, or null. */
export function waitingPrompt(output: string): string | null {
  const lines = output.replace(/\r/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  // A menu ends with its options, so the question can be a few lines up.
  const tail = lines.slice(-8);
  const last = tail[tail.length - 1] ?? "";
  if (PROMPT.some((re) => re.test(last))) return last.slice(0, 200);
  if (/^(❯|>|◯|◉|○|●|◻|\u276f)\s*\S/.test(last) || tail.some((l) => /^(❯|\u276f)\s/.test(l))) {
    const q = [...tail].reverse().find((l) => /\?/.test(l));
    if (q) return q.slice(0, 200);
  }
  return null;
}

const HINTS: { match: RegExp; hint: string; /** Only true of the browser runtime. */ browser?: true }[] = [
  {
    browser: true,
    match: /turbo\.createProject is not supported|Turbopack is not supported on this platform/i,
    hint: 'Turbopack cannot run here. Use webpack: "next dev --webpack" on Next.js 16 or later, plain "next dev" before that.',
  },
  {
    match: /@rolldown\/binding|Cannot find native binding|rolldown.*binding/i,
    hint: "Rolldown's binding does not match its version. Run: rm -rf node_modules package-lock.json && npm install",
  },
  {
    browser: true,
    match: /loading addons is disabled|ERR_DLOPEN_DISABLED|node-gyp|prebuild-install/i,
    hint: "A dependency ships a native binary, which cannot run here. Swap it for a JavaScript or WebAssembly one: bcrypt → bcryptjs, node-sass → sass, better-sqlite3 or sqlite3 → sql.js, sharp → jimp.",
  },
  {
    browser: true,
    match: /WebAssembly\.instantiate\(\): Out of memory|heap out of memory/i,
    hint: "The browser tab is out of memory. Stop servers that are not needed with kill_shell and try again.",
  },
  {
    match: /EADDRINUSE|address already in use|Port \d+ is (already )?in use/i,
    hint: "Another server already has that port. It may be the one this project started earlier: check the background shells before starting another.",
  },
  {
    match: /ERESOLVE|unable to resolve dependency tree/i,
    hint: "Two packages want different versions of the same dependency. Install versions that go together, or add --legacy-peer-deps.",
  },
  {
    match: /Missing script: /i,
    hint: "package.json has no such script. Read package.json for the scripts it has.",
  },
  {
    match: /ENOENT.*package\.json|Could not read package\.json/i,
    hint: "There is no package.json in this directory. Set cwd to the folder that has one, or create it with npm init -y.",
  },
];

/** What to do about a failure whose own message does not say. */
export function failureHint(output: string, ctx: CommandContext, installed: boolean): string | null {
  const text = output.slice(-20_000);
  // The sandbox's own shell is small. An install does not bring these.
  const missing = /jsh: command not found: (\S+)/.exec(text)?.[1];
  if (missing && ctx.kind === "webcontainer" && LOOKS.test(missing)) return `This shell has no ${missing}. Do it with node -e, or write a file with the file tools.`;
  if (!installed && ctx.pkg && Object.keys(ctx.pkg.deps).length > 0 && /command not found|not found|Cannot find (module|package)|ERR_MODULE_NOT_FOUND/i.test(text)) {
    return "The dependencies are not installed. Run npm install first.";
  }
  return HINTS.find((h) => (!h.browser || ctx.kind === "webcontainer") && h.match.test(text))?.hint ?? null;
}

/** Output with its middle left out: the start says what ran, the end says how it went. */
export function clipOutput(text: string, max: number, where?: string): string {
  const s = text.trim();
  if (s.length <= max) return s;
  const head = Math.floor(max * 0.3);
  const tail = max - head;
  const start = s.slice(0, head).replace(/\n[^\n]*$/, "");
  const end = s.slice(-tail).replace(/^[^\n]*\n/, "");
  const left = s.length - start.length - end.length;
  return `${start}\n\n… ${left.toLocaleString("en-US")} characters left out${where ? ` (${where})` : ""} …\n\n${end}`;
}

const LOOKS = /^(ls|dir|cat|type|head|tail|pwd|echo|grep|findstr|rg|find|which|where|wc|sort|uniq|cut|tree|du|stat|file|diff|jq|date|hostname|ps|true|false|test|sleep|printf|basename|dirname|seq|tr|clear)$/;
/**
 * A command worth a person's glance even in Auto mode when it runs on their own
 * computer: it deletes in bulk, publishes, changes the system, or reaches
 * outside the project folder. In the browser's sandbox (`sealed`) nothing is outside.
 */
export function needsAGlance(command: string, sealed = false): boolean {
  if (/\|\s*(sudo\s+)?(ba|z|da)?sh\b|\|\s*(node|python3?|powershell|pwsh|cmd)\b/.test(command)) return true;
  return splitCommands(command).some((p) => {
    const [prog = "", ...rest] = wordsOf(p);
    const name = prog.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
    if (!sealed && rest.some((w) => /(^|=)(~|\/(?!dev\/null)|\.\.([\\/]|$)|[A-Za-z]:[\\/])/.test(w) && !/^\/[a-z?]{1,2}$/i.test(w))) return true;
    if (/^(sudo|su|dd|mkfs.*|fdisk|shutdown|reboot|format|diskpart|reg|sc|netsh|systemctl|launchctl|crontab|schtasks|chown|taskkill|killall|pkill|ssh|scp|rsync|nc|ncat|telnet|powershell|pwsh|eval)$/.test(name)) return true;
    if (name === "rm") return rest.some((w) => /^-[a-z]*r|^--recursive$/i.test(w)) && !rest.every((w) => w.startsWith("-") || /^(\.\/)?(node_modules|dist|build|\.next|\.cache|coverage|out|package-lock\.json)\/?$/.test(w));
    if (name === "del" || name === "rmdir" || name === "rd") return rest.some((w) => /^\/s$/i.test(w));
    if (name === "chmod") return rest.some((w) => /^-R$|777/.test(w));
    if (name === "npm" || name === "pnpm" || name === "yarn") return /^(publish|unpublish|login|logout|adduser|token|owner|deprecate|access)$/.test(rest[0] ?? "") || rest.some((w) => w === "-g" || w === "--global");
    if (name === "git") return /^(push|clean|filter-branch|filter-repo|update-ref|gc)$/.test(rest[0] ?? "") || rest.includes("--hard") || rest[0] === "config";
    if (name === "gh" || name === "vercel" || name === "netlify" || name === "fly" || name === "aws" || name === "gcloud" || name === "az" || name === "kubectl" || name === "terraform") return true;
    if (name === "docker") return /^(rm|rmi|system|volume|push|kill|stop)$/.test(rest[0] ?? "");
    if (name === "curl" || name === "wget") return rest.some((w) => /^(-X|-d|--data.*|-F|--form|-T|--upload-file|--request|--post.*)$/.test(w));
    return false;
  });
}

const PUBLISHES = [
  /\bgit(\.exe)?\s+(-\S+\s+(?!push\b)(\S+\s+)??)*push\b/i,
  /\b(npm|pnpm|yarn|bun|cargo|poetry|twine|gem|dotnet\s+nuget)\s+(run\s+)?(publish|unpublish|release|deploy|push|upload)\b/i,
  /\bnpm\s+(dist-tag|deprecate|owner|access)\b/i,
  /\bdocker\s+(\S+\s+)?push\b/i,
  /\bgh\s+(pr|release|repo|gist|issue|workflow|secret)\s+(create|merge|delete|edit|close|comment|review|run|set|upload|rename|archive)\b/i,
  /\b(vercel|netlify|fly|firebase|wrangler|surge)\b(?!\s+(--version|-v|help|dev|logs?|whoami|env\s+ls|ls|list|login)\b)/i,
];
/** It puts something where other people see it, however it is written: also inside quotes, or handed to another shell. */
export const publishes = (command: string): boolean => PUBLISHES.some((re) => re.test(command));

const NPM_LOOKS = /^(ls|list|view|info|show|outdated|why|explain|root|prefix|config|search|ping|whoami|-v|--version)$/;

/** A word that points outside the project, or that the shell would replace with something else. */
const REACHES_OUT = /[$%]|(^|=)(~|\/|\.\.([\\/]|$)|[A-Za-z]:[\\/])|[\\/]\.\.([\\/]|$)/;

/**
 * Commands that only look, inside the project: safe while planning, and never
 * worth asking about. Anything that could show the rest of someone's computer
 * (a path outside, an environment variable) is not one of them.
 *
 * `sealed`: it runs in the browser's own sandbox, where outside the project there is nothing of anybody's.
 */
export function onlyLooks(command: string, sealed = false): boolean {
  const line = command.replace(/2>&1|2>\s*\/dev\/null|>\s*\/dev\/null/g, "");
  if (/[<>`]|\$\(/.test(line)) return false;
  const parts = splitCommands(line);
  if (parts.some((p) => wordsOf(p).slice(1).some((w) => (sealed ? /[$%]/ : REACHES_OUT).test(w)))) return false;
  return (
    parts.length > 0 &&
    parts.every((p) => {
      const [prog, a, ...rest] = wordsOf(p);
      if (!prog) return false;
      if (prog === "cd") return true;
      if (prog === "find") return ![a, ...rest].some((w) => /^-(exec|execdir|delete|ok|fprint)/.test(w ?? ""));
      if (prog === "sort" && [a, ...rest].some((w) => /^(-o|--output)/.test(w ?? ""))) return false;
      if (LOOKS.test(prog)) return true;
      if (prog === "npm" || prog === "pnpm" || prog === "yarn") return NPM_LOOKS.test(a ?? "");
      if (prog === "node" && a === "--check") return true;
      if (prog === "node" || prog === "npx" || prog === "tsc") return a === "-v" || a === "--version";
      if (prog === "git") return /^(status|diff|log|show|branch|rev-parse|ls-files|blame|remote|describe)$/.test(a ?? "") && !rest.some((w) => /^-[dDmM]$|^--delete$/.test(w));
      return false;
    })
  );
}
