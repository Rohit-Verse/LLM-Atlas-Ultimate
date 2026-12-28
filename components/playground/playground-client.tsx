"use client";

import * as React from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { ModelHealNotice } from "@/components/catalog/heal-notice";
import { ModelMultiPicker, SelectedModelChip } from "@/components/catalog/model-picker";
import { isFree } from "@/components/compare/answer-card";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { playgroundSurface } from "@/lib/agent/surface-summaries";
import { getModelById } from "@/lib/catalog";
import { defaultPlaygroundModels } from "@/lib/catalog/defaults";
import { textFile } from "@/lib/chat/carry";
import { formatUsd } from "@/lib/chat/cost";
import { useAddress } from "@/lib/hooks/use-address";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useHealedModels } from "@/lib/hooks/use-healed-models";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import type { Answer } from "@/lib/playground/ask";
import { useTries, type Try } from "@/lib/playground/runner";
import { DEFAULT_PARAMS, EXAMPLE_TOOLS, parseTools, uuid, type PlaygroundParams } from "@/lib/playground/types";
import { usePlaygroundStore } from "@/lib/store/playground-store";
import { extractVars, render } from "@/lib/store/prompt-store";
import { cn } from "@/lib/utils";
import { AnswerView } from "./answer-view";
import { ExportDialog } from "./export-dialog";
import { HistoryDialog } from "./history-dialog";
import { SavePrompt, Setups } from "./saved";

export const FIELD = "w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-body placeholder:text-faint focus-visible:border-action focus-visible:outline-none";

/** `?prompt=…` is the question it begins with. */
export function PlaygroundClientFromAddress() {
  const prompt = useAddress().get("prompt") ?? undefined;
  return <PlaygroundClient key={prompt} initialPrompt={prompt} />;
}

/** Instructions and settings on one side, what real models make of them on the other. */
export function PlaygroundClient({ initialPrompt }: { initialPrompt?: string }) {
  const { config, init, setConfig, setParams, resetParams, addTurn, updateTurn, removeTurn, setVariable, toggleModel } = usePlaygroundStore();
  const { tries, running, start, stop, clear } = useTries();
  const headers = useUserKeyHeaders();
  const env = useRouteEnv();
  const { startNew } = useGo();
  const [code, setCode] = React.useState(false);
  const [earlier, setEarlier] = React.useState(false);
  const { system, turns, params, models, toolsJson, variables } = config;

  // What was typed last time is in this browser only, so the server cannot draw it.
  const mounted = useMounted();

  React.useEffect(() => {
    void init();
    if (!usePlaygroundStore.getState().config.models.length) setConfig({ models: defaultPlaygroundModels() });
  }, [init, setConfig]);
  const seeded = React.useRef(false);
  React.useEffect(() => {
    if (!initialPrompt || seeded.current) return;
    seeded.current = true;
    setConfig({ turns: [{ id: uuid(), role: "user", content: initialPrompt }] });
  }, [initialPrompt, setConfig]);

  // The setup is kept between visits, and a model in it can be gone by now.
  const setModels = React.useCallback((m: string[]) => setConfig({ models: m }), [setConfig]);
  const heal = useHealedModels(models, setModels, { fallback: defaultPlaygroundModels });
  useSurfaceContext(playgroundSurface({ modelIds: models, promptChars: turns.reduce((n, t) => n + t.content.length, 0), running }));

  const blanks = React.useMemo(() => extractVars([system, ...turns.map((t) => t.content)].join("\n")), [system, turns]);
  const tools = React.useMemo(() => parseTools(toolsJson), [toolsJson]);
  const toolsError = tools && "error" in tools ? tools.error : null;
  const canRun = turns.some((t) => t.content.trim()) && models.length > 0 && !toolsError;
  const run = () => canRun && !running && void start(config, headers);

  const tokens = Math.ceil((system.length + turns.reduce((n, t) => n + t.content.length, 0)) / 4) + 16;
  const most = env
    ? models.reduce((sum, id) => {
        const m = getModelById(id);
        return m && !isFree(id, env) ? sum + (tokens * m.pricing.inputPerM + params.maxTokens * m.pricing.outputPerM) / 1e6 : sum;
      }, 0)
    : 0;

  const toChat = (t: Try, a: Answer) => {
    const said = (s: string) => render(s, t.config.variables);
    const text = [t.config.system && `## Instructions\n\n${said(t.config.system)}`, ...t.config.turns.map((x) => `## ${x.role === "user" ? "Message" : "Answer"}\n\n${said(x.content)}`), `## Answer of ${getModelById(a.modelId)?.name ?? a.modelId}\n\n${a.text}`].filter(Boolean).join("\n\n");
    startNew("chat", undefined, { files: [textFile("Playground", text)] });
  };

  return (
    <Page
      title="Playground"
      heading="Playground"
      about="Try instructions and settings against real models, then take the code."
      bar={
        <>
          <Setups />
          <Button size="sm" variant="ghost" onClick={() => setEarlier(true)}>
            Earlier
          </Button>
        </>
      }
    >
      {mounted && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-8 md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <div
            className="grid min-w-0 content-start gap-5"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                run();
              }
            }}
          >
            <label className="block font-medium">
              Instructions
              <textarea value={system} onChange={(e) => setConfig({ system: e.target.value })} rows={3} className={cn(FIELD, "mt-1.5 font-normal")} />
            </label>
            {turns.map((t, i) => (
              <div key={t.id}>
                <div className="flex min-h-8 items-center gap-2">
                  {turns.length === 1 ? (
                    <label htmlFor={t.id} className="font-medium">
                      Message
                    </label>
                  ) : (
                    <>
                      <Segmented
                        label={`Who says part ${i + 1}`}
                        value={t.role}
                        onChange={(role) => updateTurn(t.id, { role })}
                        options={[
                          { value: "user", label: "Message" },
                          { value: "assistant", label: "Its answer" },
                        ]}
                      />
                      <IconButton label={`Remove part ${i + 1}`} className="ml-auto" onClick={() => removeTurn(t.id)}>
                        <X />
                      </IconButton>
                    </>
                  )}
                </div>
                <textarea id={t.id} aria-label={turns.length > 1 ? `Part ${i + 1}` : undefined} value={t.content} onChange={(e) => updateTurn(t.id, { content: e.target.value })} rows={i === turns.length - 1 ? 4 : 2} className={cn(FIELD, "mt-1.5")} />
              </div>
            ))}
            <div className="-mt-2 flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" onClick={addTurn}>
                <Plus /> {turns[turns.length - 1]?.role === "user" ? "Add its answer" : "Add a message"}
              </Button>
              <SavePrompt body={turns.find((t) => t.role === "user")?.content ?? ""} />
            </div>

            {blanks.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {blanks.map((b) => (
                  <label key={b} className="text-sm text-soft">
                    {b}
                    <Input value={variables[b] ?? ""} onChange={(e) => setVariable(b, e.target.value)} className="mt-1" />
                  </label>
                ))}
              </div>
            )}

            <div className="grid gap-5 sm:grid-cols-2">
              <Setting label="Temperature" value={params.temperature} shown={params.temperature.toFixed(2)} min={0} max={2} step={0.05} onChange={(temperature) => setParams({ temperature })} />
              <Setting label="Longest answer" value={params.maxTokens} shown={`${params.maxTokens.toLocaleString("en-US")} tokens`} min={64} max={8192} step={64} onChange={(maxTokens) => setParams({ maxTokens })} />
            </div>
            <MoreSettings params={params} set={setParams} reset={resetParams} toolsJson={toolsJson} toolsError={toolsError} setTools={(v) => setConfig({ toolsJson: v })} />

            <div>
              <ModelHealNotice notice={heal.notice} onDismiss={heal.dismiss} className="mb-2" />
              <div className="flex flex-wrap items-center gap-2">
                {models.map((id) => (
                  <SelectedModelChip key={id} modelId={id} onRemove={toggleModel} />
                ))}
                <ModelMultiPicker selected={models} onToggle={toggleModel} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <Button onClick={stop}>Stop</Button>
              ) : (
                <Button variant="primary" onClick={run} disabled={!canRun}>
                  Run
                </Button>
              )}
              <Button variant="ghost" onClick={() => setCode(true)} disabled={!models.length}>
                Get the code
              </Button>
              {most > 0 && <span className="tnum text-sm text-muted-foreground">{formatUsd(most)} at most</span>}
            </div>
          </div>

          <div className="min-w-0 md:border-l md:border-border md:pl-6" aria-label="Answers" role="region">
            {!tries.length ? (
              <p className="text-body text-muted-foreground">Answers show here. Run it twice with different settings to compare.</p>
            ) : (
              <>
                {tries.map((t, i) => (
                  <article key={t.id} className={cn(i > 0 && "mt-6 border-t border-border pt-5")}>
                    <h2 className="mb-3 text-sm text-muted-foreground">{settingsOf(t)}</h2>
                    <div className="grid gap-6">
                      {t.answers.map((a) => (
                        <div key={a.modelId} className="min-w-0">
                          <h3 className="mb-1.5 text-body font-semibold">
                            <AppLink href={`/models/${encodeURIComponent(a.modelId)}`} className="hover:underline">
                              {getModelById(a.modelId)?.name ?? a.modelId}
                            </AppLink>
                          </h3>
                          <AnswerView answer={a} onChat={() => toChat(t, a)} />
                        </div>
                      ))}
                    </div>
                  </article>
                ))}
                {!running && (
                  <Button size="sm" variant="ghost" className="-ml-3 mt-5" onClick={clear}>
                    Clear the answers
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <ExportDialog open={code} onOpenChange={setCode} config={config} />
      <HistoryDialog open={earlier} onOpenChange={setEarlier} />
    </Page>
  );
}

/** What was set for this try, as far as it differs from what one starts with. */
function settingsOf({ config: { params: p, toolsJson } }: Try): string {
  const d = DEFAULT_PARAMS;
  return [
    `Temperature ${p.temperature.toFixed(2)}`,
    p.maxTokens !== d.maxTokens && `at most ${p.maxTokens.toLocaleString("en-US")} tokens`,
    p.topP !== d.topP && `top-p ${p.topP.toFixed(2)}`,
    p.topK !== d.topK && `top-k ${p.topK}`,
    p.reasoningEffort !== "off" && `${p.reasoningEffort} effort`,
    p.seed && `seed ${p.seed}`,
    p.jsonMode && "JSON only",
    toolsJson.trim() && "with tools",
  ]
    .filter(Boolean)
    .join(", ");
}

function Setting({ label, value, shown, min, max, step, onChange }: { label: string; value: number; shown: string; min: number; max: number; step: number; onChange: (n: number) => void }) {
  return (
    <div>
      <div className="mb-2.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="text-soft">{label}</span>
        <span className="tnum font-medium">{shown}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} aria-label={label} aria-valuetext={shown} />
    </div>
  );
}

function MoreSettings({
  params: p,
  set,
  reset,
  toolsJson,
  toolsError,
  setTools,
}: {
  params: PlaygroundParams;
  set: (p: Partial<PlaygroundParams>) => void;
  reset: () => void;
  toolsJson: string;
  toolsError: string | null;
  setTools: (json: string) => void;
}) {
  // As typed: a line that is empty for a moment is no stop word yet.
  const [stops, setStops] = React.useState(() => p.stop.join("\n"));
  return (
    <details className="group">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        More settings
      </summary>
      <div className="grid gap-5 pb-2 pt-3">
        <div className="grid gap-5 sm:grid-cols-2">
          <Setting label="Top-p" value={p.topP} shown={p.topP.toFixed(2)} min={0} max={1} step={0.05} onChange={(topP) => set({ topP })} />
          <Setting label="Top-k" value={p.topK} shown={p.topK ? String(p.topK) : "Off"} min={0} max={100} step={1} onChange={(topK) => set({ topK })} />
          <Setting label="Against repeating words" value={p.frequencyPenalty} shown={p.frequencyPenalty.toFixed(1)} min={-2} max={2} step={0.1} onChange={(frequencyPenalty) => set({ frequencyPenalty })} />
          <Setting label="Towards new subjects" value={p.presencePenalty} shown={p.presencePenalty.toFixed(1)} min={-2} max={2} step={0.1} onChange={(presencePenalty) => set({ presencePenalty })} />
        </div>
        <div className="text-sm">
          <p className="mb-1.5 text-soft">How long it thinks</p>
          <Segmented
            label="How long it thinks"
            value={p.reasoningEffort}
            onChange={(reasoningEffort) => set({ reasoningEffort })}
            options={[
              { value: "off", label: "As usual" },
              { value: "low", label: "Short" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "Long" },
            ]}
            className="[&_button]:px-2.5"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm text-soft">
            Stop at these words, one a line
            <textarea
              value={stops}
              rows={2}
              onChange={(e) => {
                setStops(e.target.value);
                set({ stop: [...new Set(e.target.value.split("\n").filter((l) => l.trim()))].slice(0, 4) });
              }}
              className={cn(FIELD, "mt-1 text-foreground")}
            />
          </label>
          <label className="text-sm text-soft">
            Seed, for the same answer each time
            <Input value={p.seed} inputMode="numeric" placeholder="Random" onChange={(e) => set({ seed: e.target.value.replace(/\D/g, "") })} className="mt-1" />
          </label>
        </div>
        <label className="flex items-center justify-between gap-3 text-sm">
          Answer in JSON only
          <Switch checked={p.jsonMode} onCheckedChange={(jsonMode) => set({ jsonMode })} />
        </label>
        <div className="text-sm">
          <div className="flex min-h-8 items-center justify-between">
            <label htmlFor="pg-tools" className="text-soft">
              Tools it may ask for, as JSON
            </label>
            {!toolsJson.trim() && (
              <Button size="sm" variant="ghost" onClick={() => setTools(EXAMPLE_TOOLS)}>
                Use an example
              </Button>
            )}
          </div>
          <textarea id="pg-tools" value={toolsJson} onChange={(e) => setTools(e.target.value)} rows={toolsJson ? 8 : 2} spellCheck={false} aria-invalid={!!toolsError} className={cn(FIELD, "mt-1 font-mono text-xs", toolsError && "border-danger")} />
          {toolsError && (
            <p role="alert" className="mt-1 text-danger">
              {toolsError}
            </p>
          )}
        </div>
        <Button
          size="sm"
          className="justify-self-start"
          onClick={() => {
            reset();
            setStops("");
          }}
        >
          Settings as they were
        </Button>
      </div>
    </details>
  );
}
