/**
 * The words in an office file. The same in the parse worker and, where there
 * is none, on the page.
 */

export type OffThreadKind = "docx" | "xlsx" | "pptx";

async function docx(buf: ArrayBuffer): Promise<string> {
  const mammoth = await import("mammoth");
  return (await mammoth.extractRawText({ arrayBuffer: buf })).value.trim();
}

async function xlsx(buf: ArrayBuffer): Promise<string> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(buf, { type: "array" });
  return wb.SheetNames.map((name) => `# ${name}\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`)
    .join("\n\n")
    .trim();
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml: string) =>
  xml.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : (NAMED[name] ?? all)));

/** Each slide's paragraphs, in the order the slides are shown. There is no XML parser in a worker. */
async function pptx(buf: ArrayBuffer): Promise<string> {
  const { strFromU8, unzipSync } = await import("fflate");
  const parts = unzipSync(new Uint8Array(buf), { filter: (f) => /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/[^/]+\.xml)$/.test(f.name) });
  const read = (path: string) => (parts[path] ? strFromU8(parts[path]) : "");
  const targets = new Map([...read("ppt/_rels/presentation.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map(([r]) => [/\bId="([^"]+)"/.exec(r)?.[1], /\bTarget="\/?(?:ppt\/)?([^"]+)"/.exec(r)?.[1]]));
  return [...read("ppt/presentation.xml").matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
    .map(([, id], i) => {
      const lines = read(`ppt/${targets.get(id)}`)
        .split("</a:p>")
        .map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => plain(t)).join(""))
        .filter((l) => l.trim());
      return `# Slide ${i + 1}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

const READ: Record<OffThreadKind, (buf: ArrayBuffer) => Promise<string>> = { docx, xlsx, pptx };

export const parseBuffer = (kind: OffThreadKind, buf: ArrayBuffer): Promise<string> => READ[kind](buf);

/**
 * What a file says, or null when it is not text. Excel on Windows still writes
 * its tables in an old encoding, and those are text too.
 */
export function textOf(buf: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 8_000).includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
