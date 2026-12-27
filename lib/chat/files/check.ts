/**
 * A file a script made, opened again and looked over before the person does.
 *
 * What comes back is said to the model: that the file opens and what is in it,
 * and what somebody would stumble over, with the place, so that it can be put
 * right in the same turn.
 */
import type { ExecFile } from "../exec/runtime";
import { withResults, workOut } from "./formulas";

export interface Checked {
  file: ExecFile;
  /** What is in it, in a line. */
  says: string;
  faults: string[];
}

export const DOCUMENT = /\.(xlsx|docx|pptx|pdf)$/i;
const MOST_FAULTS = 6;
/** Left over from a template, or never written. */
const UNFINISHED = /lorem ipsum|\[(?:insert|your|add|enter|company|client|name|date)\b[^\]\n]{0,40}\]|\bX{3,}\b/i;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const unfinished = (t: string): string[] => {
  const found = UNFINISHED.exec(t)?.[0];
  return found ? [`It still says “${found}”.`] : [];
};

async function xlsx(bytes: Uint8Array): Promise<Omit<Checked, "file"> & { bytes?: Uint8Array }> {
  const XLSX = await import("xlsx");
  const book = XLSX.read(bytes, { type: "array", cellFormula: true, cellStyles: true, cellNF: true });
  const { values, errors, formulas } = await workOut(book);
  const faults = errors.slice(0, 4).map((e) => `${e}.`);
  if (errors.length > 4) faults.push(`${errors.length - 4} more formulas come to an error.`);
  const sheets: string[] = [];
  for (const name of book.SheetNames) {
    const ws = book.Sheets[name];
    const cells = Object.keys(ws).filter((k) => k[0] !== "!");
    if (!cells.length) {
      faults.push(`The sheet “${name}” is empty.`);
      continue;
    }
    const end = XLSX.utils.decode_range(ws["!ref"]!).e;
    sheets.push(`“${name}” with ${count(end.r + 1, "row")} and ${count(end.c + 1, "column")}`);
    const narrow = new Set<string>();
    const asText = new Map<string, number>();
    for (const at of cells) {
      const cell = ws[at];
      const col = XLSX.utils.decode_cell(at).c;
      const letter = XLSX.utils.encode_col(col);
      const v = values.get(name)?.get(at) ?? cell.v;
      if (typeof v === "number") {
        let shown = cell.w ?? String(v);
        try {
          if (cell.z && cell.z !== "General") shown = XLSX.SSF.format(cell.z, v);
          else shown = String(Number(v.toPrecision(9)));
        } catch {
          /* a format it does not know */
        }
        // A number that does not fit is shown as ####. In a cell without a format it is rounded instead.
        if (cell.z && cell.z !== "General" && shown.length > (ws["!cols"]?.[col]?.wch ?? 8.43) + 1) narrow.add(letter);
      } else if (typeof v === "string" && !cell.f && /^[₹$€£]?\s?-?\d[\d,]*(\.\d+)?%?$/.test(v.trim()) && !/^0\d/.test(v.trim())) asText.set(letter, (asText.get(letter) ?? 0) + 1);
    }
    if (narrow.size) faults.push(`In “${name}” column ${[...narrow].join(", ")} is too narrow for its numbers, which show as ####.`);
    const texts = [...asText].filter(([, n]) => n > 2).map(([l]) => l);
    if (texts.length) faults.push(`In “${name}” the numbers in column ${texts.join(", ")} are text, so nothing can be added up from them.`);
    faults.push(...unfinished(XLSX.utils.sheet_to_csv(ws)));
  }
  const says = `${count(book.SheetNames.length, "sheet")}: ${sheets.join(", ")}${formulas ? `; ${count(formulas, "formula")}` : ""}`;
  return { says, faults, bytes: values.size ? await withResults(bytes, values) : undefined };
}

async function docx(bytes: Uint8Array): Promise<Omit<Checked, "file">> {
  const [{ strFromU8, unzipSync }, { parseBuffer }] = await Promise.all([import("fflate"), import("./parse-core")]);
  const body = strFromU8(unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" })["word/document.xml"]);
  const text = await parseBuffer("docx", bytes.slice().buffer as ArrayBuffer);
  const headings = (body.match(/<w:pStyle w:val="(?:Heading\d|Title)"/g) ?? []).length;
  const n = words(text);
  const faults = unfinished(text);
  if (!n) faults.push("There are no words in it.");
  if (n > 400 && !headings) faults.push("A text this long has no headings: use the styles Heading 1 and Heading 2.");
  if (/(^|\n)\s*(#{1,4} |\*\*|- \[ \])/.test(text)) faults.push("There is markdown in it (# or **), which Word shows as it is: use headings and bold runs.");
  return { says: `${count(n, "word")}, ${count(headings, "heading")}, ${count((body.match(/<w:tbl>/g) ?? []).length, "table")}`, faults };
}

const EMU = 914_400;

async function pptx(bytes: Uint8Array): Promise<Omit<Checked, "file">> {
  const { slidesOf } = await import("./slides");
  const { slides, width, height } = await slidesOf(bytes);
  const faults: string[] = [];
  slides.forEach((s, i) => {
    const here = `Slide ${i + 1}`;
    const text = s.shapes.flatMap((x) => x.paragraphs.map((p) => p.text)).join("\n");
    if (!text.trim()) faults.push(`${here} has no words on it.`);
    faults.push(...unfinished(text).map((f) => `${here}: ${f}`));
    for (const x of s.shapes) {
      if (!x.box) continue;
      const { left, top, width: w, height: h } = x.box;
      const said = x.paragraphs.map((p) => p.text).join(" ").trim().slice(0, 30);
      const which = said ? `“${said}${said.length === 30 ? "…" : ""}”` : `a ${x.kind}`;
      if (left + w > width + 0.05 * EMU || top + h > height + 0.05 * EMU || left < -0.05 * EMU || top < -0.05 * EMU) {
        // Something plain that reaches over the edge is there on purpose.
        if (said || x.kind !== "shape") faults.push(`${here}: ${which} reaches over the edge.`);
        continue;
      }
      if (x.kind !== "shape" || !said) continue;
      const inside = Math.max(0.2, w / EMU - 0.2) * 72;
      const needs = x.paragraphs.reduce((n, p) => n + Math.max(1, Math.ceil((p.text.length * p.size * 0.5) / inside)) * p.size * 1.2, 0) / 72;
      if (needs > (h / EMU) * 1.12 + 0.1) faults.push(`${here}: ${which} needs about ${needs.toFixed(1)} inches in height and its box has ${(h / EMU).toFixed(1)}, so it runs into what is below. Say less or make the box larger.`);
    }
  });
  return { says: count(slides.length, "slide"), faults };
}

/** What the lettering of our PDFs has no shapes for. */
const NO_SHAPES = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}]/u;

async function pdf(bytes: Uint8Array): Promise<Omit<Checked, "file">> {
  const { pdfText } = await import("./pdf");
  const { text, pages } = await pdfText(bytes.slice().buffer as ArrayBuffer);
  const faults = unfinished(text);
  if (NO_SHAPES.test(text)) faults.push("Its lettering has no shapes for this script, so those words are empty boxes. Make a Word file of it instead, and say why.");
  if (/<\/?(?:b|i|font|para|br)\b[^>]*>/i.test(text)) faults.push("There are tags such as <b> to read in it: text with tags has to be a Paragraph, also inside a table.");
  return { says: `${count(pages, "page")}, ${count(words(text.replace(/\[Page \d+\]/g, "")), "word")}`, faults };
}

const CHECKS = { xlsx, docx, pptx, pdf } as const;

/** Null for a file of another kind. One that does not open is a fault like the others. */
export async function checkMade(file: ExecFile): Promise<Checked | null> {
  const kind = DOCUMENT.exec(file.path)?.[1].toLowerCase() as keyof typeof CHECKS | undefined;
  if (!kind) return null;
  const bytes = file.bytes ?? (file.blob ? new Uint8Array(await file.blob.arrayBuffer()) : new TextEncoder().encode(file.text ?? ""));
  try {
    const { says, faults, ...rest } = await CHECKS[kind](bytes);
    const better = (rest as { bytes?: Uint8Array }).bytes;
    return { file: better ? { path: file.path, bytes: better } : file, says, faults: [...new Set(faults)].slice(0, MOST_FAULTS) };
  } catch (e) {
    return { file, says: "", faults: [`It does not open: ${(e as Error).message.slice(0, 160) || "it is not a file of this kind"}.`] };
  }
}

/** For the model, after what the script printed. */
export function checkedNote(checks: readonly { path: string; says: string; faults: readonly string[] }[]): string {
  return checks
    .map(({ path, says, faults }) => {
      const opens = says ? `Checked: ${path} opens and has ${says}.` : `Checked: ${path}.`;
      return faults.length ? `${opens} Put this right and save it again under the same name:\n${faults.map((f) => `- ${f}`).join("\n")}` : `${opens} Nothing is wrong with it.`;
    })
    .join("\n");
}
