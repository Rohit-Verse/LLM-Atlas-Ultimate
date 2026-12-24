import type { AgentEvent } from "./types";

/**
 * The loop's events as running snapshots, for a caller that repaints a whole
 * value rather than applying deltas.
 *
 * `runAgentLoop` reports deltas, which is what a journal or a parts renderer
 * wants. A surface that shows "the answer so far" or "every call so far" wants
 * the accumulated value instead, and each such surface used to keep its own
 * running totals — or, before this, the whole loop was wrapped (`runToolLoop`)
 * just to provide them. This is that accumulation and nothing else:
 *
 *   runAgentLoop(messages, deps, snapshotEvents({ onText, onToolCalls }))
 */

export interface SnapshotCall {
  id: string;
  name: string;
  arguments?: string;
  result?: string;
}

export interface SnapshotCallbacks {
  /** Full accumulated text so far for the current answer. "" when a preamble is dropped. */
  onText?: (text: string) => void;
  /** Full accumulated reasoning so far. */
  onReasoning?: (text: string) => void;
  /** Every tool call seen this turn, including results as they fill in. */
  onToolCalls?: (calls: SnapshotCall[]) => void;
  /** De-duplicated sources gathered across all rounds. */
  onSources?: (sources: { title: string; url: string; snippet: string }[]) => void;
  onUsage?: (u: { promptTokens?: number; completionTokens?: number; imageTokens?: number }) => void;
  onError?: (e: { message: string; code?: string }) => void;
  /** A truncated answer is being resumed. 1-based, so it reads "1 of 3". */
  onContinue?: (attempt: number, max: number) => void;
  /** Every image the model produced this turn, as they arrive. */
  onImages?: (images: { url: string; mime?: string }[]) => void;
  /** A round of tool execution finished, with the calls it made. */
  onRoundComplete?: (calls: SnapshotCall[]) => void;
  /** How large the request has grown, in characters, after any trimming. */
  onContextGrowth?: (chars: number) => void;
  /** The route rejected tools and the request was retried without them. */
  onCapability?: (capability: "tools", supported: false) => void;
  /** The route took its tools through the prompt. */
  onToolProtocol?: (protocol: "text") => void;
  /** A call is being written; `args` is everything received so far. */
  onToolCallProgress?: (call: { id: string; name: string; args: string }) => void;
  /** The provider, and for a routed alias the model, that actually answered. */
  onMeta?: (meta: { provider?: string; model?: string }) => void;
  /** Every event, untouched, for what the snapshots do not carry. */
  onEvent?: (ev: AgentEvent) => void;
}

/** An `onEvent` for `runAgentLoop` that calls back with running snapshots. */
export function snapshotEvents(cb: SnapshotCallbacks): (ev: AgentEvent) => void {
  let reasoning = "";
  const calls: SnapshotCall[] = [];
  const images: { url: string; mime?: string }[] = [];

  return (ev) => {
    cb.onEvent?.(ev);
    switch (ev.type) {
      case "text":
        cb.onText?.(ev.content);
        break;
      case "text_reset":
        cb.onText?.("");
        break;
      case "text_rewind": {
        cb.onText?.(ev.content);
        reasoning = ev.thinking;
        cb.onReasoning?.(reasoning);
        const gone = new Set(ev.calls);
        const kept = calls.filter((c) => !gone.has(c.id));
        if (kept.length < calls.length) {
          calls.splice(0, calls.length, ...kept);
          cb.onToolCalls?.([...calls]);
        }
        break;
      }
      case "thinking":
        reasoning += ev.delta;
        cb.onReasoning?.(reasoning);
        break;
      case "tool_writing":
        cb.onToolCallProgress?.({ id: ev.id, name: ev.name, args: ev.args });
        break;
      case "tool_call":
        calls.push({ id: ev.id, name: ev.name, arguments: ev.arguments });
        cb.onToolCalls?.([...calls]);
        break;
      case "tool_result": {
        const call = calls.find((c) => c.id === ev.id);
        if (call) call.result = ev.result.content;
        cb.onToolCalls?.([...calls]);
        break;
      }
      case "sources":
        cb.onSources?.(ev.sources);
        break;
      case "round_end":
        cb.onRoundComplete?.(ev.calls);
        break;
      case "image":
        images.push({ url: ev.url, mime: ev.mime });
        cb.onImages?.([...images]);
        break;
      case "usage":
        cb.onUsage?.({
          promptTokens: ev.promptTokens,
          completionTokens: ev.completionTokens,
          imageTokens: ev.imageTokens,
        });
        break;
      case "continue":
        cb.onContinue?.(ev.attempt, ev.max);
        break;
      case "context":
        cb.onContextGrowth?.(ev.chars);
        break;
      case "capability":
        cb.onCapability?.("tools", false);
        break;
      case "tool_protocol":
        cb.onToolProtocol?.("text");
        break;
      case "meta":
        cb.onMeta?.({ provider: ev.provider, model: ev.model });
        break;
      case "error":
        cb.onError?.({ message: ev.message, code: ev.code });
        break;
      default:
        break;
    }
  };
}
