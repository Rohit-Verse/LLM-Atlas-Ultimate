"use client";

/**
 * An Excel, Word, PowerPoint or PDF file, to read here. It is what the file
 * says and roughly how it looks: the file itself is for the program it is made for.
 */

import * as React from "react";
import type { CellObject, WorkSheet } from "xlsx";
import { Button } from "@/components/ui/button";
import type { Chart, Shape, Slide } from "@/lib/chat/files/slides";
import { PAPER } from "@/lib/chat/files/paper";
import { cn } from "@/lib/utils";

const KIND = /\.(xlsx?|docx|pptx|pdf)$/i;
type Shown =
  | { kind: "sheets"; names: string[]; sheets: Record<string, { text: string; number: boolean; bold: boolean }[][]>; more: Record<string, number>; charts: boolean }
  | { kind: "word"; html: string }
  | { kind: "slides"; width: number; height: number; slides: (Slide & { pictures: Map<Shape, string> })[] }
  | { kind: "pdf"; bytes: ArrayBuffer };

const ROWS = 300;
const COLUMNS = 40;

async function sheets(bytes: Uint8Array): Promise<Shown> {
  const XLSX = await import("xlsx");
  const { workOut } = await import("@/lib/chat/files/formulas");
  const book = XLSX.read(bytes, { type: "array", cellNF: true, cellFormula: true, bookFiles: true });
  // One made elsewhere has its results. What has none gets them here.
  const lacks = book.SheetNames.some((n) => Object.values(book.Sheets[n]).some((c: CellObject) => c?.f && c.v === undefined));
  const values = lacks ? (await workOut(book).catch(() => null))?.values : undefined;
  const show = (ws: WorkSheet, name: string, r: number, c: number) => {
    const at = XLSX.utils.encode_cell({ r, c });
    const cell = ws[at] as CellObject | undefined;
    const v = cell?.v ?? values?.get(name)?.get(at);
    let text = cell?.w ?? (v === undefined ? (cell?.f ? `=${cell.f}` : "") : String(v));
    if (!cell?.w && typeof v === "number" && cell?.z) {
      try {
        text = XLSX.SSF.format(cell.z, v);
      } catch {
        /* as it is */
      }
    }
    return { text, number: typeof v === "number", bold: false };
  };
  const out: Extract<Shown, { kind: "sheets" }> = { kind: "sheets", names: book.SheetNames, sheets: {}, more: {}, charts: ((book as { keys?: string[] }).keys ?? []).some((k) => k.includes("xl/charts/chart")) };
  for (const name of book.SheetNames) {
    const ws = book.Sheets[name];
    const end = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).e : { r: -1, c: -1 };
    out.more[name] = Math.max(0, end.r + 1 - ROWS);
    out.sheets[name] = Array.from({ length: Math.min(ROWS, end.r + 1) }, (_, r) => Array.from({ length: Math.min(COLUMNS, end.c + 1) }, (_, c) => show(ws, name, r, c)));
  }
  return out;
}

async function word(bytes: Uint8Array): Promise<Shown> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes.slice().buffer as ArrayBuffer }, { styleMap: ["p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh"] });
  return { kind: "word", html: value };
}

async function slides(bytes: Uint8Array): Promise<Shown> {
  const { slidesOf } = await import("@/lib/chat/files/slides");
  const deck = await slidesOf(bytes);
  return {
    kind: "slides",
    ...deck,
    slides: deck.slides.map((s) => ({ ...s, pictures: new Map(s.shapes.flatMap((x) => (x.picture ? [[x, URL.createObjectURL(new Blob([x.picture.bytes as BlobPart], { type: x.picture.mime }))] as const] : []))) })),
  };
}

const READ = { xlsx: sheets, xls: sheets, docx: word, pptx: slides, pdf: async (b: Uint8Array): Promise<Shown> => ({ kind: "pdf", bytes: b.slice().buffer as ArrayBuffer }) } as const;

const gone = "This file is no longer stored in this browser.";

export default function OfficeView({ name, load }: { name: string; load: () => Promise<Blob | null | undefined> }) {
  const [shown, setShown] = React.useState<Shown | string | null>(null);
  const from = React.useRef(load);
  from.current = load;
  React.useEffect(() => {
    let current = true;
    let made: Shown | undefined;
    const release = () => made?.kind === "slides" && made.slides.forEach((s) => s.pictures.forEach((url) => URL.revokeObjectURL(url)));
    setShown(null);
    void (async () => {
      const blob = await from.current().catch(() => null);
      if (!blob) return current && setShown(gone);
      try {
        made = await READ[KIND.exec(name)![1].toLowerCase() as keyof typeof READ](new Uint8Array(await blob.arrayBuffer()));
        if (current) setShown(made);
        else release();
      } catch {
        if (current) setShown("This file cannot be shown here. Download it to open it.");
      }
    })();
    return () => {
      current = false;
      release();
    };
  }, [name]);

  if (typeof shown === "string") return <p className="py-6 text-center text-sm text-muted-foreground">{shown}</p>;
  if (!shown) return <p className="atlas-live-text py-6 text-center text-sm text-muted-foreground">Opening {name.split("/").pop()}</p>;
  if (shown.kind === "sheets") return <Sheets book={shown} />;
  // Nothing in it can run, and no page of its own can be reached from it.
  if (shown.kind === "word") return <iframe title={name} sandbox="" srcDoc={PAPER + shown.html} className="block h-full min-h-[60dvh] w-full rounded-lg border border-border bg-white" />;
  if (shown.kind === "slides") {
    return (
      <ol className="space-y-4">
        {shown.slides.map((s, i) => (
          <li key={i}>
            <SlideView slide={s} pictures={s.pictures} width={shown.width} height={shown.height} label={`Slide ${i + 1}`} />
            <p className="tnum pt-1 text-xs text-muted-foreground">{i + 1}</p>
          </li>
        ))}
      </ol>
    );
  }
  return <Pages bytes={shown.bytes} />;
}

const letter = (c: number): string => (c >= 26 ? letter(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + (c % 26));

function Sheets({ book }: { book: Extract<Shown, { kind: "sheets" }> }) {
  const [name, setName] = React.useState(book.names[0]);
  const rows = book.sheets[name] ?? [];
  return (
    <div>
      {book.names.length > 1 && (
        <div role="tablist" aria-label="Sheets" className="mb-3 flex gap-1 overflow-x-auto">
          {book.names.map((n) => (
            <button
              key={n}
              type="button"
              role="tab"
              aria-selected={n === name}
              onClick={() => setName(n)}
              className={cn("h-8 shrink-0 rounded-lg px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60", n === name ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="tnum w-full border-collapse text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="w-10 bg-surface-2" aria-label="Row" />
              {rows[0]?.map((_, c) => (
                <th key={c} className="border-l border-border bg-surface-2 px-2 py-1 font-normal">
                  {letter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="h-8 border-t border-border">
                <th className="bg-surface-2 px-2 text-xs font-normal text-muted-foreground">{r + 1}</th>
                {row.map((cell, c) => (
                  <td key={c} className={cn("max-w-80 truncate border-l border-border px-2 py-1", cell.number && "text-right")} title={cell.text || undefined}>
                    {cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {book.charts && <p className="pt-3 text-sm text-muted-foreground">Its charts are drawn by Excel. Download it to see them.</p>}
      {book.more[name] > 0 && <p className="py-3 text-sm text-muted-foreground">{book.more[name].toLocaleString("en-US")} more rows are in the file. Download it to see them all.</p>}
    </div>
  );
}

const ANCHOR = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

function SlideView({ slide, pictures, width, height, label }: { slide: Slide; pictures: Map<Shape, string>; width: number; height: number; label: string }) {
  /** Points as a part of the width of the slide, so that the text grows with it. */
  const pt = (n: number) => `${((n * 12_700) / width) * 100}cqw`;
  const pc = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <div role="group" aria-label={label} className="relative w-full overflow-hidden rounded-lg border border-border [container-type:inline-size]" style={{ aspectRatio: `${width} / ${height}`, background: slide.background ?? "white", color: "black", fontFamily: "Calibri, Carlito, system-ui, sans-serif" }}>
      {slide.shapes.map((s, i) => {
        if (!s.box) return null;
        const place: React.CSSProperties = { position: "absolute", left: pc(s.box.left, width), top: pc(s.box.top, height), width: pc(s.box.width, width), height: pc(s.box.height, height) };
        if (s.kind === "picture") {
          const url = pictures.get(s);
          // eslint-disable-next-line @next/next/no-img-element
          return url ? <img key={i} src={url} alt="" style={place} /> : null;
        }
        if (s.kind === "chart") return s.chart ? <ChartView key={i} chart={s.chart} style={{ ...place, fontSize: pt(14) }} /> : null;
        if (s.kind === "table") {
          return (
            <table key={i} style={{ ...place, borderCollapse: "collapse", lineHeight: 1.2 }}>
              <tbody>
                {s.rows?.map((row, r) => (
                  <tr key={r}>
                    {row.map((c, k) => (
                      <td key={k} style={{ background: c.fill, color: c.color, fontWeight: c.bold ? 700 : 400, fontSize: pt(c.size), padding: `${pt(4)} ${pt(7)}`, whiteSpace: "pre-line" }}>
                        {c.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        return (
          <div key={i} style={{ ...place, background: s.fill, border: s.line ? `1px solid ${s.line}` : undefined, borderRadius: s.round === "oval" ? "50%" : s.round ? pt(8) : undefined, display: "flex", flexDirection: "column", justifyContent: ANCHOR[s.anchor], padding: `${pt(3.6)} ${pt(7.2)}` }}>
            {s.paragraphs.map((p, k) => (
              <p key={k} style={{ margin: 0, minHeight: pt(p.size * 1.2), fontSize: pt(p.size), lineHeight: 1.2, textAlign: p.align, whiteSpace: "pre-wrap", paddingLeft: p.bullet ? pt(16 + p.level * 18) : undefined, textIndent: p.bullet ? pt(-14) : undefined, marginBottom: pt(p.size * 0.3) }}>
                {p.bullet && "•  "}
                {p.runs.map((r, n) => (
                  <span key={n} style={{ color: r.color, fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? "italic" : undefined, fontSize: r.size === p.size ? undefined : pt(r.size) }}>
                    {r.text}
                  </span>
                ))}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Bars, whatever kind it is in the file: they say how much, and that is what it is looked at for here. */
function ChartView({ chart, style }: { chart: Chart; style: React.CSSProperties }) {
  const most = Math.max(1, ...chart.series.flatMap((s) => s.values).filter(Number.isFinite));
  return (
    <div role="img" aria-label={chart.series.map((s) => `${s.name}: ${chart.names.map((n, i) => `${n} ${s.values[i]}`).join(", ")}`).join(". ")} style={{ ...style, display: "flex", alignItems: "stretch", gap: "4%", padding: "3% 2%" }}>
      {chart.names.map((n, i) => (
        <div key={i} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", textAlign: "center" }}>
          <div style={{ flex: 1, display: "flex", alignItems: "flex-end", gap: "3%" }}>
            {chart.series.map((s, k) => (
              <div key={k} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
                <span>{s.values[i]?.toLocaleString("en-US")}</span>
                <div style={{ height: `${(Math.max(0, s.values[i] || 0) / most) * 85}%`, background: s.color ?? "currentColor", opacity: s.color ? 1 : 0.75 - k * 0.2 }} />
              </div>
            ))}
          </div>
          <span style={{ paddingTop: "3%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n}</span>
        </div>
      ))}
    </div>
  );
}

const AT_ONCE = 6;

function Pages({ bytes }: { bytes: ArrayBuffer }) {
  const [pages, setPages] = React.useState<{ page: number; dataUrl: string }[]>([]);
  const [wanted, setWanted] = React.useState(AT_ONCE);
  const [end, setEnd] = React.useState(false);
  React.useEffect(() => {
    let current = true;
    const from = wanted - AT_ONCE + 1;
    void import("@/lib/chat/files/pdf")
      .then((m) => m.pdfPictures(bytes, Array.from({ length: AT_ONCE }, (_, i) => from + i)))
      .catch(() => [])
      .then((more) => {
        if (!current) return;
        setPages((p) => [...p.filter((x) => x.page < from), ...more]);
        setEnd(more.length < AT_ONCE);
      });
    return () => {
      current = false;
    };
  }, [bytes, wanted]);
  return (
    <div className="space-y-4">
      {pages.map((p) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={p.page} src={p.dataUrl} alt={`Page ${p.page}`} className="block w-full rounded-lg border border-border bg-white" />
      ))}
      {!pages.length && !end && <p className="atlas-live-text py-6 text-center text-sm text-muted-foreground">Opening the pages</p>}
      {!pages.length && end && <p className="py-6 text-center text-sm text-muted-foreground">This file cannot be shown here. Download it to open it.</p>}
      {!end && pages.length === wanted && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setWanted((n) => n + AT_ONCE)}>
            Show more pages
          </Button>
        </div>
      )}
    </div>
  );
}
