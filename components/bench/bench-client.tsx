"use client";

import * as React from "react";
import { Check, Minus, Pencil, Plus, Trash2, X } from "lucide-react";
import { TestDialog } from "@/components/bench/test-dialog";
import { ModelHealNotice } from "@/components/catalog/heal-notice";
import { ModelMultiPicker, SelectedModelChip } from "@/components/catalog/model-picker";
import { Markdown } from "@/components/markdown";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { useBench, type BenchRun } from "@/lib/bench/store";
import { at, best, expects, scores, TESTS, type Cell, type Test } from "@/lib/bench/tests";
import { getModelById } from "@/lib/catalog";
import { agentGradeFreeModels } from "@/lib/catalog/agent-tier";
import { defaultBenchModels } from "@/lib/catalog/defaults";
import { modelHref } from "@/lib/catalog/links";
import { textFile } from "@/lib/chat/carry";
import { useHealedModels } from "@/lib/hooks/use-healed-models";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useKeysStore } from "@/lib/store/keys-store";
import { cn, timeAgo } from "@/lib/utils";

const MOST = 6;
const nameOf = (id: string) => getModelById(id)?.name ?? id;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function BenchClient() {
  const mounted = useMounted();
  const env = useRouteEnv();
  const headers = useUserKeyHeaders();
  const { startNew } = useGo();
  const { tests, models: picked, runs, shown, running, setTests, setModels, show, drop, start, again, stop } = useBench();
  const [editing, setEditing] = React.useState<Test | "new" | null>(null);
  const [open, setOpen] = React.useState<{ test: string; model: string } | null>(null);
  const detail = React.useRef<HTMLDivElement>(null);

  const free = React.useMemo(() => {
    const here = env ? agentGradeFreeModels(env, 3).map((m) => m.id) : [];
    return here.length > 1 ? here : defaultBenchModels();
  }, [env]);
  const models = picked ?? free;
  const heal = useHealedModels(models, setModels, { fallback: defaultBenchModels });

  const run = runs.find((r) => r.id === shown) ?? null;
  // While a result is on screen its own questions and models are, too.
  const rows = run?.tests ?? tests;
  const cols = run?.models ?? models;
  const cells = run?.cells ?? {};
  const all = scores(rows, cols, cells);
  const failed = run && !running ? rows.flatMap((t) => cols.filter((m) => cells[at(t.id, m)]?.status !== "done")).length : 0;
  const top = run && !running ? best(all) : null;

  useSurfaceContext({
    moduleId: "bench",
    summary: run ? `results of a test: ${all.map((s) => `${nameOf(s.model)} ${s.right} of ${s.judged} right`).join(", ")}` : `${tests.length} test questions, not asked yet`,
    focus: cols,
  });

  const edit = (fn: (t: Test[]) => Test[]) => {
    setTests(fn(tests));
    setEditing(null);
    show(null);
  };
  const toggle = (id: string) => {
    show(null);
    setModels(models.includes(id) ? models.filter((m) => m !== id) : models.length < MOST ? [...models, id] : models);
  };
  const look = (test: string, model: string) => {
    setOpen(open?.test === test && open.model === model ? null : { test, model });
    requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const toChat = () => {
    if (!run) return;
    const lines = [`| Question | ${cols.map(nameOf).join(" | ")} |`, `| --- | ${cols.map(() => "---").join(" | ")} |`];
    for (const t of rows) lines.push(`| ${t.title.replace(/\|/g, "/")} | ${cols.map((m) => word(cells[at(t.id, m)])).join(" | ")} |`);
    startNew("chat", undefined, { files: [textFile("Test results", lines.join("\n"))], draft: "What do these results say, and which model should I use?" });
  };

  const total = tests.length * models.length;
  return (
    <Page
      title="Bench"
      heading="Bench"
      about="Ask several models the same questions and see which gets them right."
      bar={mounted && runs.length > 0 && <Earlier runs={runs} shown={shown} locked={running} onShow={show} onDrop={drop} />}
      tools={
        <Button variant={running ? "secondary" : "primary"} disabled={!mounted || (!running && !total)} onClick={() => (running ? stop() : (setOpen(null), void start(models, headers)))}>
          {running ? "Stop" : run ? "Ask again" : `Ask ${plural(total, "question")}`}
        </Button>
      }
    >
      {mounted && (
        <>
          <ModelHealNotice notice={heal.notice} onDismiss={heal.dismiss} className="mb-3" />
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {cols.map((m) => (
              <SelectedModelChip key={m} modelId={m} onRemove={toggle} disabled={running} />
            ))}
            {cols.length < MOST && <ModelMultiPicker selected={cols} onToggle={toggle} disabled={running} />}
          </div>

          {top && <Verdict top={top} />}

          <div className="relative -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <table className="w-full border-collapse text-body">
              <thead>
                <tr className="border-b border-border-strong text-sm">
                  <th scope="col" className="min-w-44 py-2.5 pr-3 text-left font-normal text-muted-foreground">
                    Question
                  </th>
                  {cols.map((m) => (
                    <th key={m} scope="col" className="w-36 min-w-24 px-2 py-2.5 text-center font-medium">
                      <AppLink href={modelHref(m)} className="hover:underline">
                        {nameOf(m)}
                      </AppLink>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className="group border-b border-border">
                    <th scope="row" className="py-1 pr-3 text-left font-normal">
                      <button
                        type="button"
                        disabled={running || !tests.some((x) => x.id === t.id)}
                        onClick={() => setEditing(tests.find((x) => x.id === t.id) ?? null)}
                        title={expects(t.check)}
                        className="flex min-h-9 items-center gap-2 rounded-md text-left enabled:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                      >
                        {t.title}
                        {!running && <Pencil aria-hidden className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-60" />}
                      </button>
                    </th>
                    {cols.map((m) => {
                      const c = cells[at(t.id, m)];
                      const on = open?.test === t.id && open.model === m;
                      return (
                        <td key={m} className="px-1 py-1 text-center">
                          {!c || c.status === "waiting" ? (
                            <span className="text-faint">
                              <Minus aria-hidden className="inline size-4" />
                              <span className="sr-only">Not asked</span>
                            </span>
                          ) : c.status === "running" ? (
                            <span className="atlas-live-text text-sm">Asking</span>
                          ) : (
                            <button
                              type="button"
                              aria-expanded={on}
                              aria-label={`${nameOf(m)}, ${t.title}: ${word(c)}. Show the answer`}
                              onClick={() => look(t.id, m)}
                              className={cn(
                                "inline-flex h-9 min-w-20 items-center justify-center gap-1.5 rounded-lg px-2 text-sm hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4",
                                on && "bg-surface-2",
                              )}
                            >
                              {c.status === "failed" ? (
                                <span className="text-muted-foreground">No answer</span>
                              ) : c.pass === null ? (
                                <span>Read it</span>
                              ) : (
                                <>
                                  {c.pass ? <Check className="text-success" aria-hidden /> : <X className="text-danger" aria-hidden />}
                                  <span className="tnum text-xs text-muted-foreground">{c.ms ? secs(c.ms) : ""}</span>
                                </>
                              )}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              {run && (
                <tfoot>
                  <tr>
                    <th scope="row" className="py-3 pr-3 text-left font-medium">
                      Right
                    </th>
                    {all.map((s) => (
                      <td key={s.model} className="tnum px-2 py-3 text-center font-semibold">
                        {s.judged ? `${s.right} of ${s.judged}` : ""}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" disabled={running} onClick={() => setEditing("new")}>
              <Plus /> Add a question
            </Button>
            {failed > 0 && run && (
              <Button size="sm" variant="ghost" onClick={() => void again(run.id, headers)}>
                Ask the {plural(failed, "missing one")}
              </Button>
            )}
            {run && !running && (
              <Button size="sm" variant="ghost" onClick={toChat}>
                Discuss in Chat
              </Button>
            )}
            {!running && tests !== TESTS && TESTS.some((t) => !tests.some((x) => x.id === t.id)) && (
              <Button size="sm" variant="ghost" onClick={() => edit((ts) => [...TESTS.filter((t) => !ts.some((x) => x.id === t.id)), ...ts])}>
                Bring back Atlas’s own questions
              </Button>
            )}
          </div>

          <div ref={detail}>{open && run && <Detail run={run} test={open.test} model={open.model} onClose={() => setOpen(null)} />}</div>
        </>
      )}
      <TestDialog
        test={editing}
        onClose={() => setEditing(null)}
        onSave={(t) => edit((ts) => (ts.some((x) => x.id === t.id) ? ts.map((x) => (x.id === t.id ? t : x)) : [...ts, t]))}
        onRemove={(id) => edit((ts) => ts.filter((x) => x.id !== id))}
      />
    </Page>
  );
}

const word = (c?: Cell) => (!c || c.status === "waiting" ? "not asked" : c.status === "running" ? "asking" : c.status === "failed" ? "no answer" : c.pass === null ? "not judged" : c.pass ? "right" : "wrong");

function Verdict({ top }: { top: NonNullable<ReturnType<typeof best>> }) {
  const { first, level } = top;
  const names = [first, ...level].map((s) => nameOf(s.model));
  return (
    <p className="mb-4 max-w-[65ch] text-body text-soft" role="status">
      <strong className="font-semibold text-foreground">{level.length ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}</strong>{" "}
      {level.length ? "got the most right" : "got the most right,"} {level.length ? "" : `${first.right} of ${first.judged}`}
      {level.length > 0 && first.ms ? `. ${nameOf(first.model)} was the quickest of them, at ${secs(first.ms)} for a usual answer` : first.ms ? `, at ${secs(first.ms)} for a usual answer` : ""}.
    </p>
  );
}

function Detail({ run, test, model, onClose }: { run: BenchRun; test: string; model: string; onClose: () => void }) {
  const mark = useBench((s) => s.mark);
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const t = run.tests.find((x) => x.id === test);
  const key = at(test, model);
  const c = run.cells[key];
  if (!t || !c) return null;
  const long = t.question.length > 600;
  return (
    <section aria-label="The answer" className="mt-6 border-t border-border pt-5">
      <div className="mb-2 flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-lg font-semibold">
          {nameOf(model)}, {t.title}
        </h2>
        <IconButton label="Close" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <p className="max-w-[75ch] whitespace-pre-wrap break-words text-soft">{long ? `${t.question.slice(0, 180)} … ${t.question.slice(-120)}` : t.question}</p>
      <p className="mb-4 mt-1.5 text-sm text-muted-foreground">
        A right answer: {expects(t.check).replace(/^./, (x) => x.toLowerCase())}. This one is {word(c)}.
      </p>
      {c.error && (
        <p role="alert" className="mb-3 text-soft">
          {c.error}{" "}
          {/key/i.test(c.error) && (
            <button type="button" className="underline underline-offset-4" onClick={() => openKeys(true)}>
              Add a key
            </button>
          )}
        </p>
      )}
      {c.text && <Markdown>{c.text}</Markdown>}
      {c.status === "done" && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant={c.pass === true ? "secondary" : "ghost"} aria-pressed={c.pass === true} onClick={() => mark(run.id, key, true)}>
            It is right
          </Button>
          <Button size="sm" variant={c.pass === false ? "secondary" : "ghost"} aria-pressed={c.pass === false} onClick={() => mark(run.id, key, false)}>
            It is wrong
          </Button>
        </div>
      )}
    </section>
  );
}

function Earlier({ runs, shown, locked, onShow, onDrop }: { runs: BenchRun[]; shown: string | null; locked: boolean; onShow: (id: string) => void; onDrop: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" disabled={locked}>
          Earlier
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <ul className="max-h-80 overflow-y-auto">
          {runs.map((r) => (
            <li key={r.id} className="flex items-center gap-1">
              <button
                type="button"
                aria-current={r.id === shown}
                onClick={() => {
                  onShow(r.id);
                  setOpen(false);
                }}
                className={cn("min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60", r.id === shown && "bg-surface-2")}
              >
                <span className="block text-sm">{timeAgo(r.startedAt)}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {scores(r.tests, r.models, r.cells)
                    .map((s) => `${nameOf(s.model)} ${s.right} of ${s.judged}`)
                    .join(", ")}
                </span>
              </button>
              <IconButton label="Delete" onClick={() => onDrop(r.id)}>
                <Trash2 />
              </IconButton>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
