import type { ToolDef } from "@/lib/router";
import type { StoredToolCall, WebSource } from "./types";
import type { ToolResult } from "./tools";
import {
  runAgentLoop,
  type AgentLoopDeps,
  type AgentLoopResult,
  type LoopMessage,
  type WireEvent,
} from "@/lib/agent-core/loop";
import type { AgentEvent, MessagePart } from "@/lib/agent-core/types";

/**
 * The chat tool loop, as a callback-shaped view of the agent core.
 *
 * The loop itself lives in `lib/agent-core/loop.ts`, where Code runs on it too.
 * This module keeps the interface chat was written against — accumulated
 * snapshots handed to callbacks — so its callers and its tests did not have to
 * move in the same change. The tests here are therefore the regression harness
 * for the core: every behaviour they pin is exercised through the real loop.
 */

export type { LoopMessage, WireEvent };
export { DEFAULT_MAX_TOOL_ROUNDS, NO_MORE_TOOLS_NOTE } from "@/lib/agent-core/loop";

export interface ToolLoopDeps {
  /** One streaming round. `tools` is undefined when none are offered. */
  stream: (messages: LoopMessage[], tools?: ToolDef[]) => AsyncIterable<WireEvent>;
  /**
   * Run a single tool. Should not throw except on abort.
   *
   * `callId` identifies which call is running, so a tool that streams — today
   * `run_python` — can route its output to the right step in the UI.
   */
  runTool: (name: string, args: string, callId: string) => Promise<ToolResult>;
  /** Tools to offer. Empty disables the loop entirely. */
  toolDefs: ToolDef[];
  /** Cap on tool rounds. Required so a looping model can't burn the context window. */
  maxRounds?: number;
  /**
   * Cap on resume requests after a `finish_reason: "length"`. 0 disables
   * continuation entirely, which is what the short single-shot calls elsewhere
   * in the app want.
   */
  maxContinuations?: number;
  /**
   * Consulted before every round. A non-null result ends the loop and is
   * reported as `stoppedBy` / `stopReason`. `lib/chat/build-budget.ts` owns the
   * limits; the loop only needs to ask.
   */
  shouldStop?: () => { reason: string; message: string } | null;
  /** Shrink the loop's own transcript before each round. See `transcript-trim.ts`. */
  trimTranscript?: (convo: LoopMessage[], boundary: number) => LoopMessage[];
  /** Which calls may run alongside their neighbours. Absent: none, as before. */
  isConcurrencySafe?: AgentLoopDeps["isConcurrencySafe"];
  /** Bookkeeping calls whose rounds do not count toward the cap. */
  isFreeCall?: AgentLoopDeps["isFreeCall"];
  /** Messages the user queued mid-run; joined at a round boundary. */
  drainSteering?: AgentLoopDeps["drainSteering"];
  signal?: AbortSignal;
  /** Filled in place with the turn's parts as it proceeds. See the core. */
  parts?: MessagePart[];
}

export interface ToolLoopCallbacks {
  /** Full accumulated text so far for the current answer. */
  onText?: (text: string) => void;
  onReasoning?: (text: string) => void;
  /** Every tool call seen this turn, including results as they fill in. */
  onToolCalls?: (calls: StoredToolCall[]) => void;
  /** De-duplicated sources gathered across all rounds. */
  onSources?: (sources: WebSource[]) => void;
  onUsage?: (u: {
    promptTokens?: number;
    completionTokens?: number;
    imageTokens?: number;
  }) => void;
  onError?: (e: { message: string; code?: string }) => void;
  /** A truncated answer is being resumed. 1-based, so it reads "1 of 3". */
  onContinue?: (attempt: number, max: number) => void;
  /** Every image the model produced this turn, de-duplicated, as they arrive. */
  onImages?: (images: { url: string; mime?: string }[]) => void;
  /**
   * A round of tool execution finished. Carries the calls it made, so the caller
   * can judge whether the round accomplished anything.
   */
  onRoundComplete?: (calls: StoredToolCall[]) => void;
  /** How large the request has grown, in characters, after any trimming. */
  onContextGrowth?: (chars: number) => void;
  /**
   * The route rejected a capability and the request was retried without it.
   * Fired at most once per turn per capability.
   */
  onCapability?: (capability: "tools", supported: false) => void;
  /**
   * The route took its tools through the prompt. Fired at most once per turn.
   * Worth remembering: asking natively first costs a rejected round trip.
   */
  onToolProtocol?: (protocol: "text") => void;
  /**
   * A tool call is being written. `args` is everything received so far, so the
   * UI can show a file taking shape instead of a spinner. The complete call
   * still arrives through `onToolCalls`.
   */
  onToolCallProgress?: (call: { id: string; name: string; args: string }) => void;
  /** The provider, and for a routed alias the model, that actually answered. */
  onMeta?: (meta: { provider?: string; model?: string }) => void;
  /** The raw event stream, for a caller that wants more than the callbacks carry. */
  onEvent?: (ev: AgentEvent) => void;
}

export interface ToolLoopResult extends Omit<AgentLoopResult, "toolCalls" | "sources" | "parts"> {
  toolCalls: StoredToolCall[];
  sources: WebSource[];
  /** The whole turn, in the order it happened. */
  parts: MessagePart[];
}

export async function runToolLoop(
  initialMessages: LoopMessage[],
  deps: ToolLoopDeps,
  cb: ToolLoopCallbacks = {},
): Promise<ToolLoopResult> {
  // The callbacks speak in snapshots; the core speaks in deltas. These are the
  // running totals that turn one into the other.
  let reasoning = "";
  const calls: StoredToolCall[] = [];
  const images: { url: string; mime?: string }[] = [];

  return runAgentLoop(initialMessages, deps, (ev) => {
    cb.onEvent?.(ev);
    switch (ev.type) {
      case "text":
        cb.onText?.(ev.content);
        break;
      case "text_reset":
        cb.onText?.("");
        break;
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
  });
}
