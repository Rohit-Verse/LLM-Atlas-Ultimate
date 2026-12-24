"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { ModelPicker } from "@/components/catalog/model-picker";
import { CopyButton } from "@/components/conversation/message";
import { Steps } from "@/components/conversation/steps";
import { Working } from "@/components/conversation/working";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/segmented";
import { getModelById } from "@/lib/catalog";
import { AUTO_FREE_MODEL_ID } from "@/lib/catalog/agent-tier";
import { blocksOf } from "@/lib/conversation/steps";
import { ABILITIES, canJoin, inputsOf, type Flow, type FlowStep } from "@/lib/flow/graph";
import type { StepResult } from "@/lib/flow/run";

const FIELD = "mt-1 w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-body text-foreground placeholder:text-faint focus-visible:border-action focus-visible:outline-none disabled:opacity-60";

/** What the chosen step made. */
export function StepOutput({ step, result: r, locked, onAgain, onChat }: { step: FlowStep; result?: StepResult; locked: boolean; onAgain: () => void; onChat: (text: string) => void }) {
  const live = r?.status === "running";
  const blocks = r ? blocksOf(r.parts) : [];
  // The text comes once, at the end: what a model says between its tools is no result.
  const process = blocks.filter((b) => b.kind === "steps");
  return (
    <section aria-label={`What ${step.title} made`} aria-busy={live} className="min-w-0">
      <h2 className="mb-1.5 text-lg font-semibold">{step.title || "No name"}</h2>
      {!r || r.status === "waiting" ? (
        <p className="text-soft">{r ? "It starts when the steps before it are done." : "Its result will be here once the flow has run."}</p>
      ) : (
        <>
          {process.map((b, i) => b.kind === "steps" && <Steps key={b.id} steps={b.steps} live={live && !r.text && i === process.length - 1} />)}
          {r.text && (step.kind === "question" ? <p className="whitespace-pre-wrap text-body">{r.text}</p> : <Markdown streaming={live}>{r.text}</Markdown>)}
          {r.passes && (
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="mb-1.5 text-body font-semibold">What it approved</h3>
              <Markdown>{r.passes}</Markdown>
            </div>
          )}
          {live && !r.text && <Working startedAt={r.startedAt ?? null} label={r.note ?? (process.length ? undefined : "Thinking")} />}
          {r.error && (
            <p role="alert" className="mt-1 text-soft">
              {r.error}
            </p>
          )}
          {r.status === "skipped" && <p className="text-soft">A step it reads did not finish, so this one did not start.</p>}
          {r.status === "stopped" && !r.text && <p className="text-soft">Stopped before it wrote anything.</p>}
          {!live && step.kind !== "question" && (
            <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              <span className="mr-auto">
                {[r.model && r.model !== AUTO_FREE_MODEL_ID && getModelById(r.model)?.name, r.ms && `${(r.ms / 1000).toFixed(1)} s`, r.again && "second try"].filter(Boolean).join(", ")}
              </span>
              {r.text && <CopyButton text={r.passes ?? r.text} />}
              <Button size="sm" variant="ghost" disabled={locked} onClick={onAgain}>
                Run from here
              </Button>
              {r.text && (
                <Button size="sm" variant="ghost" onClick={() => onChat(r.passes ?? r.text)}>
                  Continue in Chat
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** What the chosen step is, and what it reads. */
export function StepSettings({
  flow,
  step,
  locked,
  onChange,
  onJoin,
  onPart,
  onRemove,
}: {
  flow: Flow;
  step: FlowStep;
  locked: boolean;
  onChange: (with_: Partial<FlowStep>) => void;
  onJoin: (from: string) => void;
  onPart: (from: string) => void;
  onRemove: () => void;
}) {
  const reads = inputsOf(flow, step.id);
  const could = flow.steps.filter((s) => reads.includes(s.id) || canJoin(flow, s.id, step.id));
  return (
    <section aria-label={`Settings of ${step.title}`} className="grid min-w-0 content-start gap-4">
      <div className="flex items-end gap-1">
        <label className="min-w-0 flex-1 text-sm text-soft">
          Name
          <Input value={step.title} disabled={locked} maxLength={40} onChange={(e) => onChange({ title: e.target.value })} className="mt-1 text-foreground" />
        </label>
        {flow.steps.length > 1 && (
          <IconButton label="Remove this step" disabled={locked} onClick={onRemove}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      <label className="text-sm text-soft">
        {step.kind === "question" ? "What you ask" : step.kind === "check" ? "What must be right" : "What it does"}
        <textarea value={step.text} disabled={locked} onChange={(e) => onChange({ text: e.target.value })} rows={step.kind === "question" ? 3 : 4} className={FIELD} />
      </label>
      {step.kind !== "question" && (
        <>
          <div className="text-sm text-soft">
            <span className="mb-1 block">Model</span>
            <ModelPicker value={step.model || AUTO_FREE_MODEL_ID} onChange={(model) => onChange({ model: model === AUTO_FREE_MODEL_ID ? undefined : model })} require={step.can?.length ? { tools: true } : undefined} disabled={locked} />
          </div>
          {step.kind === "step" && (
            <div className="text-sm text-soft" role="group" aria-label="What it may use">
              <span className="mb-1.5 block">It may</span>
              <div className="flex flex-wrap gap-2">
                {ABILITIES.map((a) => {
                  const on = !!step.can?.includes(a.id);
                  return (
                    <Toggle key={a.id} on={on} disabled={locked} onClick={() => onChange({ can: on ? step.can!.filter((x) => x !== a.id) : [...(step.can ?? []), a.id] })}>
                      {a.label}
                    </Toggle>
                  );
                })}
              </div>
            </div>
          )}
          {could.length > 0 && (
            <div className="text-sm text-soft" role="group" aria-label="What it reads">
              <span className="mb-1.5 block">It reads</span>
              <div className="flex flex-wrap gap-2">
                {could.map((s) => (
                  <Toggle key={s.id} on={reads.includes(s.id)} disabled={locked} onClick={() => (reads.includes(s.id) ? onPart(s.id) : onJoin(s.id))}>
                    {s.title || "No name"}
                  </Toggle>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
