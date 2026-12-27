/**
 * What is in a PDF: its words, page by page, and a page as a picture, for what
 * no text says, such as a chart, a scan or a signature.
 */

/** The line in front of each page's words. The search tells pages by it (`lib/projects/search.ts`). */
export const pageMark = (n: number): string => `[Page ${n}]`;
/** In the place of words, on a page that has none. */
export const NO_WORDS = "(No text here: this page is a picture.)";

async function open(bytes: ArrayBuffer) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  // It takes what it is given for itself, so it gets a copy.
  return pdfjs.getDocument({ data: bytes.slice(0) }).promise;
}

export interface PdfText {
  text: string;
  pages: number;
  /** The pages that are only pictures. */
  scans: number[];
}

export async function pdfText(bytes: ArrayBuffer): Promise<PdfText> {
  const doc = await open(bytes);
  try {
    const parts: string[] = [];
    const scans: number[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const said = items
        .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
        .join("")
        .trim();
      page.cleanup();
      if (!said) scans.push(n);
      parts.push(`${pageMark(n)}\n${said || NO_WORDS}`);
    }
    return { text: parts.join("\n\n"), pages: doc.numPages, scans };
  } finally {
    void doc.destroy();
  }
}

/** Large enough to read small print by, and small enough that every host takes it. */
const LONG_EDGE = 1_600;

/** Pages as pictures. One that is not there, or cannot be drawn, is left out. */
export async function pdfPictures(bytes: ArrayBuffer, pages: readonly number[]): Promise<{ page: number; dataUrl: string }[]> {
  const doc = await open(bytes);
  const out: { page: number; dataUrl: string }[] = [];
  try {
    for (const n of pages) {
      if (n < 1 || n > doc.numPages) continue;
      const page = await doc.getPage(n);
      const own = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONG_EDGE / Math.max(own.width, own.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const canvasContext = canvas.getContext("2d");
      if (!canvasContext) break;
      try {
        await page.render({ canvasContext, viewport, background: "white" }).promise;
        out.push({ page: n, dataUrl: canvas.toDataURL("image/jpeg", 0.85) });
      } catch {
        /* the others may still be drawn */
      }
      page.cleanup();
    }
  } finally {
    void doc.destroy();
  }
  return out;
}
