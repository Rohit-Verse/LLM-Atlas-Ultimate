import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { checkedNote, checkMade } from "./check";

// Outside a browser it wants the same bytes under another name.
vi.mock("mammoth", async (original) => {
  const m = await original<typeof import("mammoth")>();
  return { ...m, extractRawText: ({ arrayBuffer }: { arrayBuffer: ArrayBuffer }) => m.extractRawText({ buffer: Buffer.from(arrayBuffer) }) };
});

const zip = (parts: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
const RELS = `xmlns="http://schemas.openxmlformats.org/package/2006/relationships"`;
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** As openpyxl writes it: the formulas are there, and what they come to is not. */
function workbook(cells: Record<string, string | number>, cols = ""): Uint8Array {
  const rows = new Map<string, string[]>();
  for (const [at, v] of Object.entries(cells)) {
    const row = at.replace(/\D/g, "");
    const cell = typeof v === "number" ? `<c r="${at}" s="1"><v>${v}</v></c>` : v.startsWith("=") ? `<c r="${at}" s="1"><f>${v.slice(1)}</f><v></v></c>` : `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`;
    rows.set(row, [...(rows.get(row) ?? []), cell]);
  }
  const main = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
  return zip({
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships ${RELS}><Relationship Id="r1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${main} xmlns:r="${OFFICE}"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${RELS}><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet ${main}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${main}>${cols}<sheetData>${[...rows].map(([r, c]) => `<row r="${r}">${c.join("")}</row>`).join("")}</sheetData></worksheet>`,
  });
}
const check = async (path: string, bytes: Uint8Array) => (await checkMade({ path, bytes }))!;

describe("a workbook", () => {
  it("gets what its formulas come to", async () => {
    const got = await check("a.xlsx", workbook({ A1: "Rye", B1: 420, C1: 95, D1: "=B1*C1", A2: "All", D2: "=SUM(D1:D1)", E2: '=IF(D2>100,"good","bad")' }));
    expect(got.faults).toEqual([]);
    expect(got.says).toContain("“Sales” with 2 rows and 5 columns; 3 formulas");
    const sheet = XLSX.read(got.file.bytes, { type: "array", cellFormula: true }).Sheets.Sales;
    expect(sheet.D1).toMatchObject({ f: "B1*C1", v: 39_900 });
    expect(sheet.D2.v).toBe(39_900);
    expect(sheet.E2.v).toBe("good");
    expect(strFromU8(unzipSync(got.file.bytes!)["xl/worksheets/sheet1.xml"])).toContain("<v>39900</v>");
  });

  it("is told which formula comes to nothing good", async () => {
    const { faults } = await check("a.xlsx", workbook({ A1: 1, B1: 0, C1: "=A1/B1", D1: "=Costs!A1", E1: "=E1+1", F1: "=A1+C1" }));
    expect(faults.join("\n")).toContain("Sales!C1 is #DIV/0!");
    expect(faults.join("\n")).toContain("no sheet “Costs”");
    expect(faults.join("\n")).toContain("refers to itself");
  });

  it("is told of numbers that do not fit, and of those that are text", async () => {
    expect((await check("a.xlsx", workbook({ A1: 12_345_678 }))).faults.join()).toContain("column A is too narrow");
    expect((await check("a.xlsx", workbook({ A1: 12_345_678 }, '<cols><col min="1" max="1" width="18" customWidth="1"/></cols>'))).faults).toEqual([]);
    expect((await check("a.xlsx", workbook({ A1: "₹420", A2: "₹1,300", A3: "₹95" }))).faults.join()).toContain("are text");
  });
});

const slide = (shapes: string) =>
  zip({
    "ppt/presentation.xml": `<p:presentation xmlns:r="${OFFICE}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<Relationships ${RELS}><Relationship Id="rId1" Type="${OFFICE}/slide" Target="slides/slide1.xml"/></Relationships>`,
    "ppt/slides/slide1.xml": `<p:sld><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`,
  });
const box = (x: number, w: number, h: number, text: string) =>
  `<p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x * 914_400}" y="914400"/><a:ext cx="${w * 914_400}" cy="${h * 914_400}"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2000"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

describe("slides", () => {
  it("are fine when everything has room", async () => {
    expect(await check("a.pptx", slide(box(1, 6, 1, "Bread sells out by eleven")))).toMatchObject({ says: "1 slide", faults: [] });
  });

  it("are told what reaches over the edge, and what does not fit its box", async () => {
    expect((await check("a.pptx", slide(box(10, 6, 1, "Too far right")))).faults).toEqual(["Slide 1: “Too far right” reaches over the edge."]);
    expect((await check("a.pptx", slide(box(1, 3, 1, "word ".repeat(80))))).faults.join()).toContain("runs into what is below");
    expect((await check("a.pptx", slide(""))).faults).toEqual(["Slide 1 has no words on it."]);
  });
});

describe("a Word document", () => {
  const doc = (text: string) =>
    zip({
      "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      "_rels/.rels": `<Relationships ${RELS}><Relationship Id="r1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
      "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    });

  it("is told of gaps and of markdown", async () => {
    expect((await check("a.docx", doc("We begin in May."))).faults).toEqual([]);
    expect((await check("a.docx", doc("Dear [Your name], thank you."))).faults.join()).toContain("[Your name]");
    expect((await check("a.docx", doc("## Costs"))).faults.join()).toContain("markdown");
  });
});

describe("any of them", () => {
  it("is told when it does not open, and other files are left alone", async () => {
    const broken = await check("a.xlsx", new Uint8Array([80, 75, 3, 4, 9, 9]));
    expect(broken.faults[0]).toContain("does not open");
    expect(checkedNote([{ path: "a.xlsx", says: "", faults: broken.faults }])).toContain("save it again");
    expect(await checkMade({ path: "a.csv", text: "a,b" })).toBeNull();
  });
});
