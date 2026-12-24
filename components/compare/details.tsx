"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { BarList } from "@/components/charts/bar-list";
import { SortTable } from "@/components/charts/sort-table";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { getModelById } from "@/lib/catalog";
import type { RouteEnv } from "@/lib/catalog/availability";
import { scanMarkers } from "@/lib/compare/analysis/markers";
import type { CompareRun } from "@/lib/compare/types";
import { cn, formatUSD } from "@/lib/utils";
import { isFree } from "./answer-card";

type View = "scores" | "numbers" | "sources";

/** The scores, the measurements and the sources, for whoever wants to look behind the result. */
export function Details({ run, nameOf, env }: { run: CompareRun; nameOf: (laneId: string) => string; env: RouteEnv | null | undefined }) {
  const [open, setOpen] = React.useState(false);
  const views = [
    ...(run.scores?.length ? [{ value: "scores" as const, label: "Scores" }] : []),
    ...(run.analysis ? [{ value: "numbers" as const, label: "Speed and cost" }] : []),
    ...(run.evidence?.sources.length || run.evidence?.documents.length ? [{ value: "sources" as const, label: "Sources" }] : []),
  ];
  const [chosen, setChosen] = React.useState<View | null>(null);
  if (!views.length) return null;
  const view = views.find((v) => v.value === chosen)?.value ?? views[0].value;
  return (
    <div className="mt-3">
      <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown className={cn("transition-transform", !open && "-rotate-90")} /> How they did
      </Button>
      {open && (
        <div className="mt-3">
          {views.length > 1 && <Segmented label="What to look at" value={view} onChange={setChosen} options={views} className="mb-4" />}
          {view === "scores" ? <Scores run={run} nameOf={nameOf} /> : view === "numbers" ? <Numbers run={run} nameOf={nameOf} env={env} /> : <Sources run={run} nameOf={nameOf} />}
        </div>
      )}
    </div>
  );
}

function Scores({ run, nameOf }: { run: CompareRun; nameOf: (laneId: string) => string }) {
  const scores = [...(run.scores ?? [])].sort((a, b) => b.total - a.total);
  const criteria = run.brief?.rubric.criteria ?? [];
  const judge = run.stages.analyse.modelId;

  const save = () => {
    const rows = [["Model", "Total", ...criteria.map((c) => c.name)], ...scores.map((s) => [nameOf(s.laneId), s.total, ...criteria.map((c) => s.scores[c.id] ?? "")])];
    // A cell that begins like a formula would be run as one by a spreadsheet.
    const cell = (v: string | number) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: "comparison.csv" }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid gap-5">
      <BarList label="Scores out of ten" max={10} rows={scores.map((s) => ({ id: s.laneId, label: nameOf(s.laneId), value: s.total, shown: s.total.toFixed(1) }))} />
      {criteria.length > 0 && (
        <SortTable
          label="Score for each point"
          columns={[{ label: "Model" }, ...criteria.map((c) => ({ label: <span title={`${c.description} ${Math.round(c.weight * 100)}% of the total.`}>{c.name}</span>, numeric: true }))]}
          rows={scores.map((s) => ({ id: s.laneId, cells: [{ value: nameOf(s.laneId) }, ...criteria.map((c) => ({ value: s.scores[c.id] ?? null }))] }))}
        />
      )}
      <dl className="grid gap-3 text-sm">
        {scores.map((s) => (
          <div key={s.laneId}>
            <dt className="font-medium">{nameOf(s.laneId)}</dt>
            <dd className="max-w-[70ch] text-soft">
              {s.justification}
              {s.unsupported.length > 0 && ` Not backed by the sources: ${s.unsupported.join("; ")}.`}
            </dd>
          </div>
        ))}
      </dl>
      <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {judge && `${getModelById(judge)?.name ?? judge} gave the scores, without knowing who wrote what.`}
        <Button size="sm" onClick={save}>
          Save as a table
        </Button>
      </p>
    </div>
  );
}

function Numbers({ run, nameOf, env }: { run: CompareRun; nameOf: (laneId: string) => string; env: RouteEnv | null | undefined }) {
  const a = run.analysis!;
  const lanes = run.lanes.filter((l) => a.lanes[l.id]?.text.length.words);
  const invented = lanes.filter((l) => a.lanes[l.id].citations.fabricated.length);
  const dearer = a.frontier.filter((p) => !p.efficient && !isFree(p.laneId, env));
  return (
    <div className="grid gap-6">
      <SortTable
        label="Speed and cost"
        columns={[{ label: "Model" }, { label: "First word", numeric: true }, { label: "Tokens a second", numeric: true }, { label: "Words", numeric: true }, { label: "Sources used", numeric: true }, { label: "Cost", numeric: true }]}
        rows={lanes.map((l) => {
          const { metrics: m, text, citations } = a.lanes[l.id];
          const free = isFree(l.modelId, env);
          return {
            id: l.id,
            cells: [
              { value: nameOf(l.id) },
              { value: m.ttftMs ?? null, show: m.ttftMs ? `${(m.ttftMs / 1000).toFixed(1)} s` : "–" },
              { value: m.throughput ?? null, show: m.throughput ?? "–" },
              { value: text.length.words },
              { value: citations.cited.length },
              { value: free ? 0 : m.costUnknown ? null : m.costUsd, show: free ? "Free" : m.costUnknown ? "Not reported" : formatUSD(m.costUsd, { precise: true }) },
            ],
          };
        })}
      />
      {a.similarity.pairs.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-medium">How alike the answers are</h3>
          <BarList
            label="How alike the answers are"
            ranked={false}
            max={1}
            rows={a.similarity.pairs.map((p) => ({ id: `${p.a}|${p.b}`, label: `${nameOf(p.a)} and ${nameOf(p.b)}`, value: p.score, shown: `${Math.round(p.score * 100)}%` }))}
          />
        </div>
      )}
      {(invented.length > 0 || dearer.length > 0) && (
        <p className="text-sm text-soft">
          {invented.length > 0 && `${invented.map((l) => nameOf(l.id)).join(", ")} named sources that do not exist. `}
          {dearer.length > 0 && `${dearer.map((p) => nameOf(p.laneId)).join(", ")} cost more than a model that did as well.`}
        </p>
      )}
    </div>
  );
}

function Sources({ run, nameOf }: { run: CompareRun; nameOf: (laneId: string) => string }) {
  const pack = run.evidence!;
  const usedBy = run.lanes.map((l) => ({ id: l.id, numbers: new Set(scanMarkers(l.text).distinct) }));
  return (
    <div className="grid gap-4 text-sm">
      <p className="text-muted-foreground">
        Every model answered from the same list.
        {pack.queriesRun.length > 0 && ` Searched for: ${pack.queriesRun.join("; ")}.`}
      </p>
      <ol className="grid gap-px">
        {pack.sources.map((s, i) => {
          const by = usedBy.filter((l) => l.numbers.has(i + 1)).map((l) => nameOf(l.id));
          return (
            <li key={s.url} className="grid grid-cols-[1.75rem_minmax(0,1fr)] border-b border-border py-2.5 last:border-0">
              <span className="tnum text-muted-foreground">{i + 1}</span>
              <div className="min-w-0">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="block truncate font-medium hover:underline">
                  {s.title}
                </a>
                <p className="line-clamp-2 text-soft">{s.snippet}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{by.length ? `Used by ${by.join(", ")}` : "Not used"}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {pack.documents.length > 0 && <p className="text-soft">Your files: {pack.documents.map((d) => d.name).join(", ")}</p>}
    </div>
  );
}
