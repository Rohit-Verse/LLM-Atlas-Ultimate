import type { ArtifactType } from "./artifact-sandbox";

/**
 * What a file of a chat is, by its name.
 *
 * One answer for a file written in a reply, by a tool or by the person, so the
 * same file is never a page in one place and a listing in another. Pure.
 */

/**
 * A deck is told apart by its name: Markdown alone cannot say whether it wants
 * to be one long page or one page per slide.
 */
const SLIDES = /\.(slides|deck)\.(md|markdown)$/i;

export function fileKind(path: string): { kind: ArtifactType; lang: string } {
  if (SLIDES.test(path)) return { kind: "slides", lang: "markdown" };
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  switch (ext) {
    case "html":
    case "htm":
      return { kind: "html", lang: "html" };
    case "svg":
      return { kind: "svg", lang: "svg" };
    case "mmd":
    case "mermaid":
      return { kind: "mermaid", lang: "mermaid" };
    case "jsx":
      return { kind: "react", lang: "jsx" };
    case "tsx":
      return { kind: "react", lang: "tsx" };
    case "md":
    case "markdown":
      // Something written to be kept is laid out in pages, not as a message.
      return { kind: "document", lang: "markdown" };
    default:
      return { kind: "code", lang: ext || "text" };
  }
}

/** What a file is called when nobody named it. The same each time, so a second try is a new version and not a second file. */
export function defaultPath(kind: ArtifactType, lang: string): string {
  switch (kind) {
    case "html":
      return "index.html";
    case "react":
      return lang === "tsx" ? "App.tsx" : "App.jsx";
    case "svg":
      return "image.svg";
    case "mermaid":
      return "diagram.mmd";
    case "slides":
      return "presentation.slides.md";
    case "document":
    case "markdown":
      return "document.md";
    case "code":
      return `snippet.${/^[a-z0-9]{1,8}$/i.test(lang) ? lang : "txt"}`;
  }
}

/** The Preview pane shows it better than its source does. */
export const isShown = (path: string): boolean => fileKind(path).kind !== "code";

/** Rows and columns, which are read as a table and not as text. */
/** An office file or a PDF: there is a view of it here (`components/chat/office-view.tsx`). */
export const isDocument = (path: string): boolean => /\.(xlsx?|docx|pptx|pdf)$/i.test(path);

export const isTable = (path: string): boolean => /\.(csv|tsv)$/i.test(path);

/**
 * Which of several files to open: the one the others belong to, not the one
 * that comes first in the alphabet.
 */
export function entryPathOf(paths: readonly string[]): string | null {
  const order: ((p: string) => boolean)[] = [
    (p) => p === "index.html",
    (p) => /^index\.[jt]sx$/.test(p),
    (p) => /^(src\/)?App\.[jt]sx$/.test(p),
    (p) => /\.html?$/i.test(p),
    (p) => /\.[jt]sx$/i.test(p),
    (p) => /\.(md|markdown)$/i.test(p),
  ];
  for (const is of order) {
    const hit = paths.find(is);
    if (hit) return hit;
  }
  return paths[0] ?? null;
}
