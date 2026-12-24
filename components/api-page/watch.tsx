"use client";

import * as React from "react";
import { Check, Minus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { beginTrace, trace, type Trace, type TraceEvent, type TraceLine } from "@/lib/router/trace";
import { postSSE } from "@/lib/sse-client";
import { cn } from "@/lib/utils";

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const said = (l: TraceLine): string => {
  const took = secs((l.to ?? 0) - l.from);
  return l.state === "asking" ? "Asking" : l.state === "answered" && l.to === undefined ? "Thinking" : l.state === "answered" ? `First word after ${took}` : l.state === "failed" ? `Could not answer, ${took}` : `Quiet for ${took}`;
};

/** A real request, and who was asked on the way to the answer. */
export function Watch({ body, nameOf }: { body: { modelId: string } & Record<string, unknown>; nameOf: (id: string) => string }) {
  const headers = useUserKeyHeaders();
  const [t, setT] = React.useState<Trace | null>(null);
  const [live, setLive] = React.useState(false);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);

  const send = async () => {
    const ctrl = (abort.current = new AbortController());
    const from = performance.now();
    let now = beginTrace(body.modelId);
    const step = (ev: TraceEvent) => {
      now = trace(now, ev, Math.round(performance.now() - from));
      if (abort.current === ctrl) setT(now);
    };
    setT(now);
    setLive(true);
    try {
      for await (const ev of postSSE<TraceEvent>("/api/v1/router/chat", body, ctrl.signal, headers)) step(ev);
      if (now.totalMs === undefined) step({ type: "done" });
    } catch (e) {
      step(ctrl.signal.aborted ? { type: "done" } : { type: "error", message: (e as Error).message });
    }
    if (abort.current === ctrl) setLive(false);
  };

  return (
    <div>
      {t && (
        <ul className="mb-3" aria-label="Who was asked" aria-live="polite">
          {t.lines.map((l, i) => (
            <li key={i} className="flex min-h-10 items-center gap-3 border-b border-border">
              <span aria-hidden className={cn("[&_svg]:size-4", l.state === "answered" ? "text-success" : l.state === "failed" ? "text-danger" : "text-muted-foreground")}>
                {l.state === "answered" ? <Check /> : l.state === "failed" ? <X /> : <Minus className={l.state === "asking" ? "opacity-0" : undefined} />}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{nameOf(l.model)}</span>
              <span className={cn("tnum shrink-0 text-sm text-muted-foreground", (l.state === "asking" || l.to === undefined) && "atlas-live-text")}>{said(l)}</span>
            </li>
          ))}
        </ul>
      )}
      {t?.text && <p className="mb-2 whitespace-pre-wrap text-body">{t.text}</p>}
      {t?.error && (
        <p role="alert" className="mb-2 text-soft">
          {t.error}
        </p>
      )}
      {t?.totalMs !== undefined && !t.error && <p className="tnum mb-3 text-sm text-muted-foreground">{[`${secs(t.totalMs)} in all`, t.tokens && `${t.tokens.toLocaleString("en-US")} tokens`].filter(Boolean).join(", ")}</p>}
      <Button onClick={() => (live ? abort.current?.abort() : void send())}>{live ? "Stop" : t ? "Send it again" : "Send a request"}</Button>
    </div>
  );
}
