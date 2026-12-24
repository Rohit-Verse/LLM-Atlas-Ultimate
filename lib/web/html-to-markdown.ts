/**
 * A web page as markdown a model can read.
 *
 * Dependency-free and deliberately modest. A page fetched for an answer needs
 * its words, headings, links, lists, code and tables; it does not need its
 * scripts, styles, navigation chrome, forms or SVG. Readability-grade
 * extraction would be better on hostile layouts, but it is a large dependency
 * for the difference, and the model is good at ignoring a stray menu.
 *
 * Pure string work, so it runs on the server route and in tests alike.
 */

const DROP_BLOCKS = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "canvas",
  "iframe",
  "form",
  "button",
  "select",
  "nav",
  "footer",
  "aside",
  "head",
];

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

/** The `<title>`, decoded and trimmed, or "". */
export function htmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeEntities(m[1].replace(/\s+/g, " ")).trim() : "";
}

/** The main content when the page marks it, else the body, else everything. */
function mainRegion(html: string): string {
  for (const tag of ["main", "article"]) {
    const m = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
    if (m && m[1].replace(/<[^>]+>/g, "").trim().length > 200) return m[1];
  }
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  return body ? body[1] : html;
}

function absolutize(href: string, base?: string): string {
  if (!base) return href;
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

/** Inline markup inside one block: links, emphasis, code, breaks. */
function inline(s: string, base?: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const label = text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!label) return "";
      if (/^(javascript|data):/i.test(href) || href.startsWith("#")) return label;
      return `[${label}](${absolutize(decodeEntities(href), base)})`;
    })
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<img\b[^>]*alt\s*=\s*["']([^"']*)["'][^>]*>/gi, (_m, alt: string) => (alt ? `[image: ${alt}]` : ""))
    .replace(/<[^>]+>/g, "");
}

function table(inner: string, base?: string): string {
  const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) =>
    [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) =>
      decodeEntities(inline(c[1], base)).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim(),
    ),
  );
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (!width) return "";
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
  const [head, ...rest] = rows;
  return [
    `| ${pad(head).join(" | ")} |`,
    `| ${Array(width).fill("---").join(" | ")} |`,
    ...rest.map((r) => `| ${pad(r).join(" | ")} |`),
  ].join("\n");
}

/**
 * Convert an HTML document (or fragment) to markdown.
 *
 * `baseUrl` turns relative links absolute, so a link the model cites from the
 * page still goes somewhere.
 */
export function htmlToMarkdown(html: string, baseUrl?: string): string {
  let s = mainRegion(html.replace(/<!--[\s\S]*?-->/g, ""));
  for (const tag of DROP_BLOCKS) {
    s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi"), "");
    s = s.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi"), "");
  }

  // Blocks that must not be reflowed come out first, as placeholders.
  const kept: string[] = [];
  const keep = (text: string) => {
    kept.push(text);
    return `\n\n\u0000${kept.length - 1}\u0000\n\n`;
  };
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, body: string) =>
    keep("```\n" + decodeEntities(body.replace(/<[^>]+>/g, "")).replace(/\n+$/, "") + "\n```"),
  );
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_m, body: string) => keep(table(body, baseUrl)));

  s = s
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n: string, body: string) =>
      `\n\n${"#".repeat(Number(n))} ${inline(body, baseUrl).replace(/\s+/g, " ").trim()}\n\n`,
    )
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, body: string) =>
      `\n- ${inline(body, baseUrl).replace(/\s+/g, " ").trim()}`,
    )
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, body: string) =>
      `\n\n> ${inline(body, baseUrl).replace(/\s+/g, " ").trim()}\n\n`,
    )
    .replace(/<\/?(p|div|section|ul|ol|header|figure|figcaption|dl|dt|dd|tr)\b[^>]*>/gi, "\n\n")
    .replace(/<hr\b[^>]*>/gi, "\n\n---\n\n");

  s = decodeEntities(inline(s, baseUrl));

  // Collapse whitespace inside lines, then blank-line runs between them.
  s = s
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // eslint-disable-next-line no-control-regex -- the marks put in above, which no page contains
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)] ?? "");
}
