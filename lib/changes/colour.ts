/**
 * Code with its words coloured, line by line. The colouring is fetched the
 * first time it is wanted; until then, and for what it does not know, the
 * lines are plain.
 */
export interface Word {
  text: string;
  /** A class of highlight.js, coloured in globals.css. */
  look?: string;
}

const LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  json: "json", md: "markdown", mdx: "markdown", py: "python", css: "css", scss: "scss", less: "less",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml", svelte: "xml",
  yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", go: "go", rs: "rust", java: "java", kt: "kotlin", swift: "swift",
  sh: "bash", bash: "bash", sql: "sql", rb: "ruby", php: "php", c: "c", h: "c", cpp: "cpp", cs: "csharp",
};
/** Longer ones would hold up the page for a moment. */
const MOST = 150_000;

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  properties?: { className?: unknown };
}

/** A coloured tree cut into its lines. */
export function linesOf(root: Node): Word[][] {
  const out: Word[][] = [[]];
  const walk = (n: Node, look?: string) => {
    if (n.type === "text") {
      (n.value ?? "").split("\n").forEach((t, i) => {
        if (i) out.push([]);
        if (t) out[out.length - 1].push(look ? { text: t, look } : { text: t });
      });
      return;
    }
    const own = Array.isArray(n.properties?.className) ? n.properties.className.join(" ") : undefined;
    for (const c of n.children ?? []) walk(c, own ?? look);
  };
  walk(root);
  return out;
}

let loaded: Promise<{ highlight: (lang: string, text: string) => unknown; registered: (lang: string) => boolean }> | null = null;

export async function colour(path: string, text: string): Promise<Word[][] | null> {
  const lang = LANG[path.split(".").pop()?.toLowerCase() ?? ""];
  if (!lang || !text || text.length > MOST) return null;
  loaded ??= import("lowlight").then((m) => m.createLowlight(m.common));
  try {
    const low = await loaded;
    return low.registered(lang) ? linesOf(low.highlight(lang, text) as Node) : null;
  } catch {
    loaded = null;
    return null;
  }
}
