/**
 * Turning office files into text. Shared by the parse worker and its
 * main-thread fallback, so both produce exactly the same text.
 */

export type OffThreadKind = "docx" | "xlsx" | "csv";

export async function parseDocxBuffer(buf: ArrayBuffer): Promise<string> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.extractRawText({ arrayBuffer: buf });
  return value.trim();
}

export async function parseXlsxBuffer(buf: ArrayBuffer): Promise<string> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(buf, { type: "array" });
  return wb.SheetNames.map((name) => `# ${name}\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`)
    .join("\n\n")
    .trim();
}

export async function parseCsvText(text: string): Promise<string> {
  try {
    const Papa = (await import("papaparse")).default;
    const parsed = Papa.parse(text.trim(), { skipEmptyLines: true });
    return (parsed.data as string[][]).map((r) => r.join("\t")).join("\n");
  } catch {
    return text;
  }
}

export async function parseBuffer(kind: OffThreadKind, buf: ArrayBuffer): Promise<string> {
  switch (kind) {
    case "docx":
      return parseDocxBuffer(buf);
    case "xlsx":
      return parseXlsxBuffer(buf);
    case "csv":
      return parseCsvText(new TextDecoder().decode(buf));
  }
}
