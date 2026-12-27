/**
 * What the formulas of a workbook come to.
 *
 * A script writes a formula without its result, and Excel works it out when the
 * file is opened. A phone, a mail preview and this app do not: there the cell
 * is empty. So the results are worked out here and written into the file, and
 * a formula that comes to an error is found before the person finds it.
 */
import type { CellObject, WorkBook } from "xlsx";

type Value = string | number | boolean | null;

export interface Worked {
  /** By sheet, then by cell. */
  values: Map<string, Map<string, string | number | boolean>>;
  /** "Sheet1!B5 is #DIV/0!" */
  errors: string[];
  formulas: number;
}

const MOST = 20_000;

export async function workOut(book: WorkBook): Promise<Worked> {
  const [{ default: Parser }, XLSX] = await Promise.all([import("fast-formula-parser"), import("xlsx")]);
  const { utils } = XLSX;
  const values: Worked["values"] = new Map();
  const errors: string[] = [];
  let formulas = 0;
  for (const name of book.SheetNames) for (const at of Object.keys(book.Sheets[name])) if (at[0] !== "!" && (book.Sheets[name][at] as CellObject).f) formulas++;
  if (!formulas || formulas > MOST) return { values, errors, formulas };

  const sheetOf = (name: string) => book.SheetNames.find((n) => n.toLowerCase() === name.toLowerCase());
  const ends = new Map(book.SheetNames.map((n) => [n, book.Sheets[n]["!ref"] ? utils.decode_range(book.Sheets[n]["!ref"]!).e : { r: 0, c: 0 }]));
  const known = new Map<string, Value | Error>();
  const underWay = new Set<string>();

  const read = (sheet: string, r: number, c: number): Value => {
    const at = utils.encode_cell({ r, c });
    const cell = book.Sheets[sheet][at] as CellObject | undefined;
    if (!cell) return null;
    if (!cell.f) return cell.v instanceof Date ? (cell.v.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000 : ((cell.v as Value | undefined) ?? null);
    const key = `${sheet}!${at}`;
    let got = known.get(key);
    if (got === undefined) {
      if (underWay.has(key)) throw named("#REF! (it refers to itself)");
      underWay.add(key);
      try {
        got = parser.parse(cell.f, { sheet, row: r + 1, col: c + 1 }) as Value;
        if (got && typeof got === "object") throw got;
        if (typeof got === "number" && !Number.isFinite(got)) throw named("#NUM!");
      } catch (e) {
        got = e as Error;
      }
      underWay.delete(key);
      known.set(key, got);
    }
    if (got instanceof Error) throw got;
    return got;
  };
  const from = (sheet: string) => {
    const found = sheetOf(sheet);
    if (!found) throw named(`#REF! (there is no sheet “${sheet}”)`);
    return found;
  };
  const parser = new Parser({
    onCell: ({ sheet, row, col }) => read(from(sheet), row - 1, col - 1),
    onRange: ({ sheet, from: a, to: b }) => {
      const name = from(sheet);
      // A whole column is as long as the sheet is.
      const end = ends.get(name)!;
      const rows: Value[][] = [];
      for (let r = a.row - 1; r <= Math.min(b.row - 1, Math.max(end.r, a.row - 1)); r++) {
        const row: Value[] = [];
        for (let c = a.col - 1; c <= Math.min(b.col - 1, Math.max(end.c, a.col - 1)); c++) row.push(read(name, r, c));
        rows.push(row);
      }
      return rows;
    },
  });

  for (const sheet of book.SheetNames) {
    const here = new Map<string, string | number | boolean>();
    for (const at of Object.keys(book.Sheets[sheet])) {
      if (at[0] === "!" || !(book.Sheets[sheet][at] as CellObject).f) continue;
      const { r, c } = utils.decode_cell(at);
      try {
        here.set(at, read(sheet, r, c) ?? 0);
      } catch (e) {
        const what = nameOf(e);
        // What this cannot work out, Excel may well.
        if (what) errors.push(`${sheet}!${at} is ${what}`);
      }
    }
    values.set(sheet, here);
  }
  return { values, errors, formulas };
}

const named = (name: string) => Object.assign(new Error(name), { name });
/** The error as Excel would show it, or nothing when only this calculator is at a loss. */
function nameOf(e: unknown): string | null {
  const said = `${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`;
  return /#(?:REF!|DIV\/0!|VALUE!|N\/A|NUM!|NULL!)(?: \([^)]*\))?/.exec(said)?.[0] ?? null;
}

const xml = (t: string) => t.replace(/[<>&]/g, (c) => (c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&amp;"));

/** The file with the results in it. What it cannot place it leaves as it is. */
export async function withResults(bytes: Uint8Array, values: Worked["values"]): Promise<Uint8Array> {
  const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
  const parts = unzipSync(bytes);
  const read = (path: string) => (parts[path] ? strFromU8(parts[path]) : "");
  const targets = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map(([r]) => [/\bId="([^"]+)"/.exec(r)?.[1], /\bTarget="\/?(?:xl\/)?([^"]+)"/.exec(r)?.[1]]));
  const names = [...values.keys()];
  [...read("xl/workbook.xml").matchAll(/<sheet\b[^>]*\br:id="([^"]+)"/g)].forEach(([, id], i) => {
    const path = `xl/${targets.get(id)}`;
    const of = values.get(names[i]);
    if (!of?.size || !parts[path]) return;
    parts[path] = strToU8(
      read(path).replace(/<c\b([^>]*)>(<f\b[^>]*>[^<]*<\/f>)(?:<v\s*\/>|<v><\/v>)<\/c>/g, (all, attributes: string, f: string) => {
        const v = of.get(/\br="([A-Z]+\d+)"/.exec(attributes)?.[1] ?? "");
        if (v === undefined) return all;
        const rest = attributes.replace(/\st="[^"]*"/, "");
        const [kind, text] = typeof v === "number" ? ["", String(v)] : typeof v === "boolean" ? [' t="b"', v ? "1" : "0"] : [' t="str"', xml(v)];
        return `<c${rest}${kind}>${f}<v>${text}</v></c>`;
      }),
    );
  });
  return zipSync(parts, { level: 6 });
}
