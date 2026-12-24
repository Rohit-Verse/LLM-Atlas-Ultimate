/** One question to one model, as a page shows it: the text as it comes, and what it took. */

import { isAccessCode, reportAccessError } from "@/lib/billing/access-notice";
import { messageCostUsd } from "@/lib/chat/cost";
import { postSSE, SSEHttpError } from "@/lib/sse-client";
import type { RunMetrics, RunToolCall } from "./types";

export interface Answer {
  modelId: string;
  status: "running" | "done" | "stopped" | "failed";
  text: string;
  reasoning: string;
  toolCalls: RunToolCall[];
  error?: string;
  /** It would answer with a key of the person's own. */
  needsKey?: boolean;
  metrics: RunMetrics;
}

interface Event {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: string;
  promptTokens?: number;
  completionTokens?: number;
  finishReason?: string;
  message?: string;
  code?: string;
  provider?: string;
}

/** A page is drawn at most this often while an answer comes in. */
const DRAW_MS = 48;

export const waiting = (modelId: string): Answer => ({ modelId, status: "running", text: "", reasoning: "", toolCalls: [], metrics: {} });

/** Never throws: what went wrong is in the answer. */
export async function ask(modelId: string, body: unknown, o: { headers?: Record<string, string>; signal: AbortSignal; onChange?: (a: Answer) => void }): Promise<Answer> {
  const a = waiting(modelId);
  const from = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      o.onChange?.({ ...a });
    }, DRAW_MS);
  };
  const first = () => (a.metrics.ttftMs ??= Math.round(performance.now() - from));
  try {
    for await (const ev of postSSE<Event>("/api/v1/router/chat", body, o.signal, o.headers)) {
      if (ev.type === "meta") a.metrics.provider = ev.provider;
      else if (ev.type === "delta") {
        first();
        a.text += ev.text ?? "";
      } else if (ev.type === "reasoning") {
        first();
        a.reasoning += ev.text ?? "";
      } else if (ev.type === "tool_call") a.toolCalls = [...a.toolCalls, { id: ev.id ?? String(a.toolCalls.length), name: ev.name ?? "", arguments: ev.arguments }];
      else if (ev.type === "usage") {
        a.metrics.promptTokens = ev.promptTokens;
        a.metrics.completionTokens = ev.completionTokens;
      } else if (ev.type === "done") a.metrics.finishReason = ev.finishReason;
      else if (ev.type === "error") {
        a.error = ev.message ?? "The model did not answer.";
        a.needsKey = ev.code === "key_required";
      }
      draw();
    }
  } catch (e) {
    if (!o.signal.aborted) {
      a.error = (e as Error).message;
      if (e instanceof SSEHttpError) {
        // A limit of the plan has a window of its own.
        if (isAccessCode(e.code)) reportAccessError(e.status, { error: e.code, message: e.message });
        else a.needsKey = e.code === "key_required" || e.status === 402;
      }
    }
  }
  clearTimeout(timer);
  const { metrics: m } = a;
  m.totalMs = Math.round(performance.now() - from);
  const writing = m.totalMs - (m.ttftMs ?? 0);
  if (m.completionTokens && writing > 50) m.tps = m.completionTokens / (writing / 1000);
  m.costUsd = messageCostUsd(modelId, m.promptTokens, m.completionTokens) || undefined;
  if (!a.error && !o.signal.aborted && !a.text && !a.toolCalls.length) a.error = "The model sent nothing back.";
  a.status = o.signal.aborted ? "stopped" : a.error && !a.text ? "failed" : "done";
  o.onChange?.({ ...a });
  return a;
}
