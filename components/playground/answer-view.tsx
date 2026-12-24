"use client";

import * as React from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { isFree } from "@/components/compare/answer-card";
import { Working } from "@/components/conversation/working";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { getModelById } from "@/lib/catalog";
import { formatUsd } from "@/lib/chat/cost";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import type { Answer } from "@/lib/playground/ask";
import { useKeysStore } from "@/lib/store/keys-store";

const pretty = (json?: string) => {
  try {
    return JSON.stringify(JSON.parse(json ?? ""), null, 2);
  } catch {
    return json ?? "";
  }
};

/** One model's answer, and what it took. */
export function AnswerView({ answer: a, onChat }: { answer: Answer; onChat?: () => void }) {
  const env = useRouteEnv();
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const [copied, setCopied] = React.useState(false);
  const [since] = React.useState(() => Date.now());
  const live = a.status === "running";
  const { metrics: m } = a;
  const took = [
    m.totalMs && `${(m.totalMs / 1000).toFixed(1)} s`,
    m.ttftMs && m.totalMs && m.totalMs - m.ttftMs > 500 && `first word after ${(m.ttftMs / 1000).toFixed(1)} s`,
    m.completionTokens && `${m.completionTokens.toLocaleString("en-US")} tokens`,
    m.tps && `${Math.round(m.tps)} a second`,
    isFree(a.modelId, env) ? "free" : env && m.costUsd && formatUsd(m.costUsd),
    m.finishReason === "length" && "cut at the longest answer",
    a.status === "stopped" && "stopped",
  ].filter(Boolean);
  const copy = () =>
    navigator.clipboard.writeText(a.text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  return (
    <section aria-label={`${getModelById(a.modelId)?.name ?? a.modelId}'s answer`} aria-busy={live} className="min-w-0 text-body">
      {a.reasoning && <More label={live && !a.text ? "Thinking" : "What it thought"}>{a.reasoning}</More>}
      {a.toolCalls.map((t) => (
        <More key={t.id} label={`Wants to use ${t.name}`} code>
          {pretty(t.arguments)}
        </More>
      ))}
      {a.text && <Markdown streaming={live}>{a.text}</Markdown>}
      {live && !a.text && <Working startedAt={since} label={a.reasoning ? undefined : "Thinking"} />}
      {a.error && (
        <div role="alert" className="mt-1 text-soft">
          {a.error}
          {a.needsKey && (
            <Button size="sm" className="mt-2 block" onClick={() => openKeys(true)}>
              Add a key
            </Button>
          )}
        </div>
      )}
      {!live && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="tnum min-w-0 flex-1">{took.join(", ")}</span>
          {a.text && (
            <>
              <IconButton label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
                {copied ? <Check /> : <Copy />}
              </IconButton>
              {onChat && (
                <Button size="sm" variant="ghost" onClick={onChat}>
                  Continue in Chat
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function More({ label, code, children }: { label: string; code?: boolean; children: string }) {
  return (
    <details className="group mb-2 text-sm">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        {label}
      </summary>
      <div className={`max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l border-border pl-3 text-soft ${code ? "font-mono text-xs" : ""}`}>{children}</div>
    </details>
  );
}
