/**
 * A chart a model wrote, as data.
 *
 * Asked for one simple shape, models also write what they have seen most: the
 * shape Chart.js takes, or labels beside a list of series. All of them say the
 * same thing, so all of them are read. What cannot be read is null, and the
 * reader sees the text instead of a broken picture.
 *
 * Pure.
 */
export interface ChartSpec {
  type: "bar" | "line" | "scatter";
  title?: string;
  /** "$" goes before the number, anything else after it. */
  unit?: string;
  /** The column that names each row. For a scatter, the one along the bottom. */
  x: string;
  series: string[];
  rows: Record<string, string | number | null>[];
}

const MAX_ROWS = 400;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

const TYPES: Record<string, ChartSpec["type"]> = {
  bar: "bar",
  column: "bar",
  horizontalbar: "bar",
  // A share is read more surely from a length than from an angle.
  pie: "bar",
  donut: "bar",
  doughnut: "bar",
  line: "line",
  area: "line",
  scatter: "scatter",
  bubble: "scatter",
  point: "scatter",
};

function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const n = Number(v.replace(/[$€£₹,%\s]/g, ""));
  return v.trim() && Number.isFinite(n) ? n : null;
}

/** `labels` beside `[{ label, data }]`, as rows. */
function fromSeries(labels: unknown, sets: unknown): Json[] | null {
  if (!Array.isArray(labels) || !Array.isArray(sets) || !sets.length || !sets.every((s) => isObject(s) && Array.isArray(s.data))) return null;
  return labels.map((label, i) => {
    const row: Json = { label };
    (sets as Json[]).forEach((s, n) => (row[words(s.label) ?? words(s.name) ?? (sets.length > 1 ? `Series ${n + 1}` : "Value")] = (s.data as unknown[])[i]));
    return row;
  });
}

export function parseChart(text: string): ChartSpec | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(j)) return null;
  const type = TYPES[String(j.type ?? "bar").toLowerCase().replace(/[^a-z]/g, "")];
  if (!type) return null;

  const raw = Array.isArray(j.data)
    ? j.data
    : isObject(j.data)
      ? fromSeries(j.data.labels, j.data.datasets)
      : fromSeries(j.labels ?? j.categories, j.series ?? j.datasets);
  const data = raw?.filter(isObject).slice(0, MAX_ROWS) ?? [];
  if (!data.length) return null;

  const keys = [...new Set(data.flatMap((r) => Object.keys(r)))];
  const numeric = (k: string) => {
    const said = data.map((r) => r[k]).filter((v) => v !== null && v !== undefined && v !== "");
    return said.length > 0 && said.every((v) => toNumber(v) !== null);
  };
  const named = (v: unknown) => (typeof v === "string" && keys.includes(v) ? v : undefined);

  const x =
    named(j.x) ?? named(j.xKey) ?? (type === "scatter" ? keys.find(numeric) : (keys.find((k) => /^(label|name|category|x|date|month|year|day)$/i.test(k)) ?? keys.find((k) => !numeric(k)) ?? keys[0]));
  if (!x || (type === "scatter" && !numeric(x))) return null;
  const wanted = Array.isArray(j.series) ? j.series.map(named) : [named(j.y) ?? named(j.yKey)];
  const asked = wanted.filter((k): k is string => !!k && k !== x && numeric(k));
  const series = asked.length ? asked : keys.filter((k) => k !== x && numeric(k));
  if (!series.length) return null;

  return {
    type,
    title: words(j.title),
    unit: words(j.unit),
    x,
    series: type === "scatter" ? series.slice(0, 1) : series,
    rows: data.map((r) => Object.fromEntries(keys.map((k) => [k, k === x && type !== "scatter" ? String(r[k] ?? "") : numeric(k) ? toNumber(r[k]) : (words(r[k]) ?? (typeof r[k] === "number" ? r[k] : null))]))),
  };
}

/** A value with its unit, short enough for an axis when asked. */
export function chartNumber(n: number, unit = "", short = false): string {
  const said = new Intl.NumberFormat("en-US", short ? { notation: "compact", maximumFractionDigits: 1 } : { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1 }).format(n);
  if (!unit) return said;
  if (/^[$€£₹]$/.test(unit)) return n < 0 ? `-${unit}${said.slice(1)}` : `${unit}${said}`;
  return unit === "%" ? `${said}%` : short ? said : `${said} ${unit}`;
}
