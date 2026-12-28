"use client";

import * as React from "react";
import { useLandscape } from "@/lib/relief/stage";
import { ChevronRight, Plus } from "lucide-react";
import { ModelHealNotice } from "@/components/catalog/heal-notice";
import { ModelMultiPicker } from "@/components/catalog/model-picker";
import { Working } from "@/components/conversation/working";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/segmented";
import { useSurfaceCommands } from "@/lib/agent/surface-commands";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { compareSurface } from "@/lib/agent/surface-summaries";
import { lowestPlanWithLanes } from "@/lib/billing/entitlements";
import { getModelById } from "@/lib/catalog";
import { agentGradeFreeModels } from "@/lib/catalog/agent-tier";
import { defaultCompareModels } from "@/lib/catalog/defaults";
import { resolveModelIds } from "@/lib/catalog/resolve";
import { headlines } from "@/lib/compare/analysis";
import { estimateRunCost } from "@/lib/compare/cost";
import { suggestionsForTurn } from "@/lib/compare/follow-ups";
import { planLanes, type LaneModel } from "@/lib/compare/lanes";
import { compareRepo } from "@/lib/compare/repo";
import { planResume } from "@/lib/compare/resume";
import { compareRuntime } from "@/lib/compare/runtime";
import { buildLedger } from "@/lib/compare/session-ledger";
import { withNames } from "@/lib/compare/synthesis";
import { MAX_LANES, type CompareRun } from "@/lib/compare/types";
import { answered, awards, doing, isBusy } from "@/lib/compare/view";
import { useAddress } from "@/lib/hooks/use-address";
import { useHealedModels } from "@/lib/hooks/use-healed-models";
import { useProviders } from "@/lib/hooks/use-providers";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useLaneCap } from "@/lib/store/entitlements-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { formatUSD } from "@/lib/utils";
import { AnswerCard, isFree, PickCard } from "./answer-card";
import { AskBox, PLAIN, type Asking } from "./ask-box";
import { Details } from "./details";
import { Earlier } from "./history";
import { Result } from "./result";
import { useCompareDriving, useCompareElsewhere, useCompareView } from "./use-compare-run";

/** As many as it starts with. */
const FEW = 3;
const nameOf = (id: string) => getModelById(id)?.name ?? id;

/** `?models=a,b` chooses them, `?session=…` goes on with an earlier one. */
export function CompareClientFromAddress() {
  const address = useAddress();
  const models = address.get("models") ?? "";
  const session = address.get("session") ?? undefined;
  return <CompareClient key={`${models} ${session}`} initialIds={models.split(",").map((s) => s.trim()).filter(Boolean)} sessionId={session} />;
}

/**
 * One question to several models, and what their answers come to.
 *
 * The work itself lives in `lib/compare/runtime.ts` and goes on when this page
 * is left. Here it is only shown and asked for.
 */
export function CompareClient({ initialIds, sessionId }: { initialIds?: string[]; sessionId?: string }) {
  const providers = useProviders();
  const env = useRouteEnv();
  const headers = useUserKeyHeaders();
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const { cap } = useLaneCap(MAX_LANES);
  const connect = () => openKeys(true);

  const view = useCompareView();
  const driving = useCompareDriving();
  const elsewhere = useCompareElsewhere();
  const run = view?.current ?? null;
  const session = view?.session ?? null;
  const earlier = view?.turns.slice(0, -1) ?? [];
  const busy = !!run && isBusy(run, driving || elsewhere);

  const [question, setQuestion] = React.useState("");
  const [asking, setAsking] = React.useState<Asking>(PLAIN);
  const [again, setAgain] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);

  // ── Which models ───────────────────────────────────────────────────────────

  /** What the person or the address chose. Until then: what is free and answers here. */
  const [chosen, setChosen] = React.useState<string[] | null>(() => {
    const asked = resolveModelIds(initialIds ?? []);
    return asked.length ? asked : null;
  });
  const start = React.useMemo(() => {
    const here = env ? agentGradeFreeModels(env, FEW).map((m) => m.id) : [];
    return here.length > 1 ? here.slice(0, FEW) : defaultCompareModels();
  }, [env]);
  const models = React.useMemo(() => (session?.modelIds ?? chosen ?? start).slice(0, cap), [session?.modelIds, chosen, start, cap]);
  const setModels = React.useCallback(
    (ids: string[]) => {
      const next = [...new Set(ids)].slice(0, cap);
      if (compareRuntime.getSnapshot()) compareRuntime.changeLanes(next);
      else setChosen(next);
    },
    [cap],
  );
  const now = React.useRef(models);
  now.current = models;
  const heal = useHealedModels(models, setModels, { fallback: defaultCompareModels });

  useSurfaceContext(compareSurface({ modelIds: models, running: busy, question: run?.config.question ?? question }));
  useSurfaceCommands(
    React.useMemo(
      () => ({
        moduleId: "compare",
        accepts: ["select" as const],
        run: (command) => {
          if (command.kind !== "select") return false;
          const ids = command.op === "clear" ? [] : command.modelIds;
          setModels(command.op === "add" ? [...now.current, ...ids] : command.op === "remove" ? now.current.filter((id) => !ids.includes(id)) : ids);
          return true;
        },
      }),
      [setModels],
    ),
  );

  const plan = React.useMemo(() => (env ? planLanes({ config: { question, modelIds: models, depth: asking.depth }, env }) : null), [env, question, models, asking.depth]);
  const cost = React.useMemo(() => {
    if (!plan || !env || models.every((id) => isFree(id, env))) return undefined;
    const about = estimateRunCost({ question, lanes: plan.lanes, depth: asking.depth, lookup: (id) => getModelById(id) as LaneModel | undefined }).expected;
    return about > 0 ? `About ${formatUSD(about, { precise: true })}` : undefined;
  }, [plan, env, models, question, asking.depth]);
  const able = plan ? plan.lanes.filter((l) => !l.blocked).length : 0;

  // ── Asking ─────────────────────────────────────────────────────────────────

  const ask = () => {
    const q = question.trim();
    if (!q || !env || busy || !able) return;
    setQuestion("");
    setOpen(null);
    setUnfinished(null);
    if (session) {
      void compareRuntime.askFollowUp(q, { env, refreshEvidence: again });
      return setAgain(false);
    }
    void compareRuntime.start({
      config: { question: q, modelIds: models, depth: asking.depth, web: asking.web ? undefined : false },
      env,
      headers,
      incognito: asking.temporary,
      documents: asking.files.filter((f) => f.text && !f.failed).map((f) => ({ name: f.name, text: f.text! })),
    });
    setAsking((a) => ({ ...a, files: [] }));
  };
  const askAgain = () => {
    if (!run || !session || !env) return;
    setOpen(null);
    void compareRuntime.start({ config: { ...run.config, modelIds: session.modelIds }, env, headers, incognito: session.incognito, documents: run.evidence?.documents });
  };
  const fresh = () => {
    setChosen(session?.modelIds ?? chosen);
    compareRuntime.close();
    setQuestion("");
    setAsking(PLAIN);
    setAgain(false);
    setOpen(null);
  };

  // ── Going on with an earlier one ───────────────────────────────────────────

  const openSession = (id: string) => {
    if (!env) return;
    setOpen(null);
    void compareRuntime.openSession(id, env, headers);
  };
  const asked = React.useRef(sessionId);
  React.useEffect(() => {
    if (!env || !asked.current) return;
    void compareRuntime.openSession(asked.current, env, headers);
    asked.current = undefined;
  }, [env, headers]);

  /** One that was cut off, by a closed page for instance. Offered, not taken up unasked: it can cost money. */
  const [unfinished, setUnfinished] = React.useState<{ id: string; title: string } | null>(null);
  React.useEffect(() => {
    if (run || !env || asked.current) return;
    let gone = false;
    void (async () => {
      for (const s of await compareRepo().listSessions(5)) {
        if (Date.now() - s.updatedAt > 6 * 3600_000) continue;
        const last = (await compareRepo().loadSession(s.id))?.runs.sort((a, b) => (a.turnIndex ?? 0) - (b.turnIndex ?? 0)).at(-1);
        if (last && !planResume(last).complete) return void (!gone && setUnfinished({ id: s.id, title: s.title }));
      }
    })().catch(() => {});
    return () => {
      gone = true;
    };
  }, [run, env]);

  // ── Reading them beside each other ─────────────────────────────────────────

  const bodies = React.useRef(new Map<string, HTMLDivElement>());
  const [together, setTogether] = React.useState(false);
  const [long, setLong] = React.useState(false);
  const moving = React.useRef(false);
  React.useEffect(() => {
    setLong([...bodies.current.values()].filter((el) => el.scrollHeight > el.clientHeight + 8).length > 1);
  }, [run?.lanes, open]);
  /** By how far along they are, not by lines: that is where the matching passage is. */
  const follow = (from: HTMLDivElement) => {
    const range = from.scrollHeight - from.clientHeight;
    if (!together || moving.current || range <= 0) return;
    moving.current = true;
    for (const el of bodies.current.values()) if (el !== from) el.scrollTop = (from.scrollTop / range) * (el.scrollHeight - el.clientHeight);
    requestAnimationFrame(() => (moving.current = false));
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable], [role=dialog], [role=menu]");
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === ".") {
        e.preventDefault();
        return compareRuntime.stopAll();
      }
      if (typing) return;
      if (mod && e.key === "\\") {
        e.preventDefault();
        setTogether((t) => !t);
      } else if (!mod && !e.altKey && /^[1-6]$/.test(e.key)) {
        const lane = compareRuntime.getSnapshot()?.current.lanes[Number(e.key) - 1];
        if (lane?.text) setOpen((o) => (o === lane.id ? null : lane.id));
      } else if (e.key === "Escape") setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // ── The page ───────────────────────────────────────────────────────────────

  const spent = view ? buildLedger(view.session, view.turns) : null;
  const paid = !!spent && spent.costUsd > 0 && session!.modelIds.some((id) => !isFree(id, env));
  const suggestions = run && !busy ? suggestionsForTurn(run).map((s) => withNames(s, run.synthesis?.labels, nameOf)) : [];
  const notes = run?.analysis ? headlines(run, run.analysis, nameOf) : [];

  const notice =
    !providers.loading && !providers.any
      ? { text: "No model can answer here yet. Add a key to begin; several are free.", actions: [{ label: "Add a key", onClick: connect }] }
      : elsewhere
        ? { text: "This comparison is running in another tab. You can follow it here." }
        : unfinished && !run
          ? {
              text: `“${unfinished.title}” was not finished.`,
              actions: [
                { label: "Continue it", onClick: () => (openSession(unfinished.id), setUnfinished(null)) },
                { label: "Leave it", onClick: () => setUnfinished(null) },
              ],
            }
          : null;

  useLandscape(run ? null : "compare");

  return (
    <Page
      title="Compare"
      hint={paid ? `${spent!.costIncomplete ? "At least " : ""}${formatUSD(spent!.costUsd, { precise: true })} so far` : undefined}
      heading="Compare"
      about="Ask once and read the answers side by side."
      bar={
        <>
          {session && (
            <Button variant="ghost" size="sm" onClick={fresh}>
              <Plus /> New comparison
            </Button>
          )}
          <Earlier current={session} onOpen={openSession} />
        </>
      }
    >
      <div className="max-w-[47.5rem]">
        <ModelHealNotice notice={heal.notice} onDismiss={heal.dismiss} className="mb-2" />
        <AskBox
          value={question}
          onChange={setQuestion}
          onSend={ask}
          running={busy && driving}
          onStop={() => compareRuntime.stopAll()}
          asking={asking}
          onAsking={(p) => setAsking((a) => ({ ...a, ...p }))}
          following={!!session}
          again={again}
          onAgain={setAgain}
          models={models}
          onToggleModel={(id) => (models.includes(id) ? models.length > 1 && setModels(models.filter((x) => x !== id)) : setModels([...models, id]))}
          cap={cap}
          cost={cost}
          notice={notice}
          disabled={elsewhere}
        />
        {suggestions.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <Toggle key={s} on={false} onClick={() => setQuestion(s)} className="max-w-full">
                <span className="truncate">{s}</span>
              </Toggle>
            ))}
          </div>
        )}
      </div>

      {!run ? (
        <div className="mt-6">
          <Beside n={models.length}>
            {models.map((id, i) => (
              <PickCard
                key={id}
                id={id}
                env={env}
                problem={plan?.lanes.find((l) => l.id === id)?.blocked?.message}
                onChange={(to) => setModels(models.map((x, at) => (at === i ? to : x)))}
                onRemove={models.length > 1 ? () => setModels(models.filter((x) => x !== id)) : undefined}
                onConnectKey={connect}
              />
            ))}
          </Beside>
          <ModelMultiPicker
            selected={models}
            onToggle={(id) => setModels(models.includes(id) ? models.filter((x) => x !== id) : [...models, id])}
            max={cap}
            label="Add a model"
            fullLabel={cap < MAX_LANES ? `${cap} on your plan. ${lowestPlanWithLanes(cap + 1).name} compares more` : `${MAX_LANES} is the limit`}
            className="mt-3"
          />
        </div>
      ) : (
        <div className="mt-6">
          {earlier.map((t) => (
            <Turn key={t.id} run={t} />
          ))}
          <div className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2">
            <h2 className="min-w-0 flex-[1_1_20rem] text-pretty text-lg font-semibold">{run.config.question}</h2>
            {long && !open && (
              <Toggle on={together} onClick={() => setTogether(!together)}>
                Scroll together
              </Toggle>
            )}
          </div>
          <Beside n={run.lanes.length}>
            {run.lanes.map((lane) => (
              <AnswerCard
                key={lane.id}
                lane={lane}
                env={env}
                best={run.kept === lane.id}
                awards={busy ? "" : awards(run, lane.id)}
                settled={!busy}
                open={open === lane.id}
                onOpen={() => setOpen(open === lane.id ? null : lane.id)}
                onBest={driving && answered(run).length > 1 ? () => compareRuntime.keepLane(lane.id) : undefined}
                onStop={driving ? () => compareRuntime.stopLane(lane.id) : undefined}
                onRetry={driving && env ? () => void compareRuntime.retryLane(lane.id, env) : undefined}
                onConnectKey={connect}
                onScroll={follow}
                body={(el) => void (el ? bodies.current.set(lane.id, el) : bodies.current.delete(lane.id))}
              />
            ))}
          </Beside>
          {busy && <Working startedAt={run.createdAt} label={doing(run)} />}
          {(!busy || (run.synthesis && run.stages.synthesis.status === "done")) && (
            <>
              <Result run={run} notes={notes} nameOf={nameOf} onAgain={driving && !busy ? askAgain : undefined} onMerge={driving && answered(run).length > 1 ? () => void compareRuntime.merge() : undefined} />
              <Details run={run} nameOf={nameOf} env={env} />
            </>
          )}
        </div>
      )}
    </Page>
  );
}

/** Cards beside each other for as long as each keeps a readable width. */
function Beside({ n, children }: { n: number; children: React.ReactNode }) {
  const across = n === 4 ? 2 : Math.min(n, 3);
  return (
    <div className="grid gap-3.5" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, max(16rem, calc((100% - ${(across - 1) * 0.875}rem) / ${across}))), 1fr))` }}>
      {children}
    </div>
  );
}

/** A question asked before the present one, folded to a line. */
function Turn({ run }: { run: CompareRun }) {
  const kept = run.kept && nameOf(run.kept);
  return (
    <details className="group mb-2 border-b border-border pb-2">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <span className="min-w-0 flex-1 truncate font-medium">{run.config.question}</span>
        {kept && <span className="shrink-0 text-xs text-muted-foreground">Your pick: {kept}</span>}
      </summary>
      <div className="grid gap-5 py-3 pl-6 text-sm">
        {run.synthesis?.answer && <Markdown className="max-w-[70ch]">{withNames(run.synthesis.answer, run.synthesis.labels, nameOf)}</Markdown>}
        {answered(run).map((l) => (
          <section key={l.id}>
            <h3 className="mb-1 font-medium">{nameOf(l.id)}</h3>
            <Markdown className="max-w-[70ch] text-soft">{l.text}</Markdown>
          </section>
        ))}
        {!answered(run).length && <p className="text-muted-foreground">No model answered.</p>}
      </div>
    </details>
  );
}
