import { notWritten, pageCss, pictureOf, standInFor, type PageNotes } from "./page-css";
import { isProjectPath, resolveSpecifier, type FileMap } from "./page-files";
import { LIBRARY_TITLES, fontNamed, libraryFile, libraryGlobal, packageOf } from "./page-libs";

/**
 * Turning the modules of a project into scripts that run in a page.
 *
 * Each file becomes CommonJS by Babel and is put behind a small `require`. By
 * hand it only looks easy: a default export, a re-export, two files that import
 * each other or two that both have a `Button` are what Babel and `require`
 * have right already.
 *
 * What a module imports is read from what Babel makes of it, not from the
 * source: there, a comment and a type that is gone afterwards look like imports
 * too, and a page came to nothing over a line that was commented out.
 *
 * Babel is handed in, so this is pure and can be tested without a browser.
 */

/** Babel, as far as it is used here. */
export type Transform = (
  code: string,
  options: { filename: string; presets: unknown[]; plugins: unknown[]; comments?: boolean; sourceType?: "module" | "script"; retainLines?: boolean },
) => { code?: string | null };

export interface Bundle {
  /** The registry and all modules. Nothing in it runs before it is asked for. */
  code: string;
  /** Styles the modules import, in that order. */
  styles: { path: string; css: string }[];
  /** What the model has to put right before this can run. */
  errors: string[];
  /** The files that take part, those others need first. */
  order: string[];
}

/** Guard against an input that would lock up the browser. */
export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)(\?.*)?$/i;
const MEDIA = /\.(mp3|wav|ogg|mp4|webm|woff2?|ttf|otf|glb|gltf|pdf)(\?.*)?$/i;

/** Every address a source file imports, for a look at it without Babel. */
export function scanImports(code: string): string[] {
  const source = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const out = new Set<string>();
  for (const re of [
    /\bimport\s+[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(?\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bexport\s+[^'"]*?from\s*['"]([^'"]+)['"]/g,
  ]) {
    for (const m of source.matchAll(re)) out.add(m[1]);
  }
  return [...out];
}

/** One name for another, as an import map gives it: whole, or for everything below it. */
function mapped(spec: string, map: Readonly<Record<string, string>>): string {
  if (map[spec]) return map[spec];
  const at = Object.keys(map)
    .filter((k) => k.endsWith("/") && spec.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return at ? map[at] + spec.slice(at.length) : spec;
}

/** A value in the place of a module. */
const instead = (value: unknown) => `({__esModule:true,default:${JSON.stringify(value)}})`;

/**
 * The names a style module is used by. They stay what they are: two files with
 * the same one would meet, which is rare in a page and never fatal.
 */
function classNames(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
    out[name] = name;
    out[name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())] = name;
  }
  return out;
}

export function bundleModules(
  entries: string | readonly string[],
  files: FileMap,
  transform: Transform,
  notes: PageNotes,
  map: Readonly<Record<string, string>> = {},
): Bundle {
  const roots = [entries].flat();
  const errors = new Set<string>();
  const styles: Bundle["styles"] = [];
  const order: string[] = [];
  const parts: string[] = [REGISTRY];
  const seen = new Set<string>();
  const define = (path: string, code: string, later = false) => parts.push(`window.__atlas_def(${JSON.stringify(path)}, ${later ? "async " : ""}function(module, exports, require){\n${code}\n});`);

  let size = 0;
  for (const path of roots) if (!files.has(path)) errors.add(`Entry file "${path}" not found.`);
  for (const src of files.values()) size += src.length;
  if (size > MAX_BUNDLE_BYTES) errors.add(`The project is ${Math.round(size / 1024)} KB, over the ${MAX_BUNDLE_BYTES / 1024} KB that can be put into one page.`);
  if (errors.size) return { code: "", styles, errors: [...errors], order };

  /** What stands in the place of `require("…")`. */
  const required = (from: string, asked: string): string => {
    const spec = mapped(asked, map);
    const target = resolveSpecifier(from, spec, files);
    if (target) {
      visit(target);
      return `require(${JSON.stringify(target)})`;
    }
    if (isProjectPath(spec)) {
      // A picture nobody can write, and a stylesheet that is still to come, are no reason to show nothing.
      if (PICTURE.test(spec)) return instead(standInFor(spec));
      if (MEDIA.test(spec)) return instead("");
      if (/\.(css|scss|sass|less)$/.test(spec)) {
        notes.warnings.add(notWritten(from, "stylesheet", asked));
        return instead({});
      }
      errors.add(`${from}: cannot resolve import "${asked}".`);
      return instead(null);
    }
    const want = packageOf(spec);
    if (want?.name.startsWith("@fontsource") || (want && /(^|\/)[\w.-]*css(\/|$)/.test(want.path))) {
      const file = want.name.startsWith("@fontsource") ? fontNamed(spec) : libraryFile(want, "style");
      if (file) notes.runtime.add(file);
      return instead({});
    }
    const global = want && libraryGlobal(want);
    if (!global) {
      errors.add(`${from}: cannot resolve import "${asked}". A page runs without a network, so only these can be imported: ${LIBRARY_TITLES.join(", ")}. Use one of them or write that part yourself.`);
      return instead(null);
    }
    notes.libraries.push(want);
    return `require(${JSON.stringify(`~${global}`)})`;
  };

  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    const src = files.get(path) ?? "";

    if (/\.css$/i.test(path)) {
      styles.push({ path, css: pageCss(path, src, files, notes) });
      define(path, /\.module\.css$/i.test(path) ? `module.exports=${JSON.stringify(classNames(src))};` : "");
    } else if (/\.json$/i.test(path)) {
      try {
        define(path, `module.exports=${JSON.stringify(JSON.parse(src))};`);
      } catch (e) {
        errors.add(`${path}: ${(e as Error).message}`);
      }
    } else if (pictureOf(path, src)) {
      define(path, `module.exports=${instead(pictureOf(path, src))};`);
    } else if (/\.(txt|md|csv|html?)$/i.test(path)) {
      define(path, `module.exports=${instead(src)};`);
    } else {
      const out = compile(path, src, transform, errors);
      if (out) {
        if (out.waits && !roots.includes(path)) errors.add(`${path}: \`await\` outside a function only works in the script the page starts with. Put it into an async function.`);
        if (/\bReact\.(createElement|Fragment)\b/.test(out.code)) notes.libraries.push({ name: "react-dom", path: "", version: "" });
        for (const [, names] of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/font\/google["']/g)) {
          for (const name of names.split(",")) {
            const file = fontNamed(name.trim().split(/\s+as\s+/)[0]);
            if (file) notes.runtime.add(file);
          }
        }
        define(path, out.code.replace(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g, (_, _q, spec: string) => required(path, spec)), out.waits);
      }
    }
    order.push(path);
  };
  for (const path of roots) visit(path);

  return { code: parts.join("\n"), styles, errors: [...errors], order };
}

/** What Vite and the like put into a module, and what is left of it in a page. */
const META: readonly [RegExp, string][] = [
  [/\bimport\.meta\.env\b/g, "window.__atlas_env"],
  [/\bimport\.meta\.url\b/g, '"about:srcdoc"'],
  [/\bimport\.meta\.(hot|glob)\b/g, "undefined"],
];

function compile(path: string, src: string, transform: Transform, errors: Set<string>): { code: string; waits: boolean } | null {
  let waits = false;
  const watch = () => ({
    visitor: {
      AwaitExpression(at: { getFunctionParent: () => unknown }) {
        if (!at.getFunctionParent()) waits = true;
      },
    },
  });
  const typed = /\.[mc]?tsx?$/i.test(path);
  try {
    const { code } = transform(META.reduce((s, [find, put]) => s.replace(find, put), src), {
      filename: path,
      comments: false,
      // So that a fault is found in the file by the line it has here (`page-place.ts`).
      retainLines: true,
      sourceType: "module",
      presets: [
        ["react", {}],
        // In plain TypeScript `<T>(x: T) => x` is a function and not a tag.
        ["typescript", { allExtensions: true, isTSX: !/\.[mc]?ts$/i.test(path), onlyRemoveTypeImports: !typed }],
      ],
      plugins: [["transform-modules-commonjs", { strictNamespace: false }], "transform-dynamic-import", watch],
    });
    return { code: code ?? "", waits };
  } catch (e) {
    errors.add(`${path}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * JSX in an ordinary script, as `text/babel` has it.
 *
 * `const` becomes `var` there, as it does with Babel in a page: two scripts
 * that both start with `const { useState } = React` are common and must not
 * end in "already declared".
 */
export function compileScript(path: string, src: string, transform: Transform): string {
  return (
    transform(src, {
      filename: path,
      retainLines: true,
      sourceType: "script",
      presets: [["react", {}], ["typescript", { allExtensions: true, isTSX: true, onlyRemoveTypeImports: true }]],
      plugins: ["transform-block-scoping"],
    }).code ?? ""
  );
}

/**
 * `require`, and where the modules wait for it.
 *
 * What a module exports is kept before the module runs, so two that import each
 * other see what is there so far, as in Node, and not each other forever.
 * A name that starts with `~` is a library, by its path on `window`.
 */
const REGISTRY = `(function(){
var defs={},cache={};
window.__atlas_env={MODE:"production",PROD:true,DEV:false,SSR:false,BASE_URL:"/"};
if(!window.process)window.process={env:{NODE_ENV:"production"}};
function library(name){
  var parts=name.split("."),cur=window;
  for(var i=0;i<parts.length&&cur!=null;i++)cur=cur[parts[i]];
  if(cur==null)throw new Error("Cannot resolve module '"+name+"'");
  if(cur.__esModule)return cur;
  var w={__esModule:true,default:cur},own=parts[parts.length-1];
  for(var k in cur)if(!(k in w))w[k]=cur[k];
  if(!(own in w))w[own]=cur;
  return w;
}
window.__atlas_def=function(path,factory){defs[path]=factory};
window.__atlas_require=function(path){
  if(cache[path])return cache[path].exports;
  if(path.charAt(0)==="~")return (cache[path]={exports:library(path.slice(1))}).exports;
  if(!defs[path])throw new Error("Cannot resolve module '"+path+"'");
  var m=cache[path]={exports:{}};
  defs[path](m,m.exports,window.__atlas_require);
  return m.exports;
};
})();`;

/** Run a module as a page's script. */
export const runModule = (path: string) => `window.__atlas_require(${JSON.stringify(path)});`;

/**
 * Run a module and show what it exports, unless it has done so itself.
 *
 * Both are common and neither is wrong: a file that calls `createRoot`, and one
 * that only exports the component.
 */
export const mountModule = (path: string) => `(function(){
var out=window.__atlas_require(${JSON.stringify(path)}),root=document.getElementById("root");
if(!root||root.hasChildNodes())return;
var C=out&&(out.default||out.App);
if(typeof C==="function"||C&&C.$$typeof)ReactDOM.createRoot(root).render(React.createElement(C));
})();`;

