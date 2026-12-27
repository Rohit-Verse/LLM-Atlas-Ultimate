/**
 * One question to a model that may use some tools, from first word to last:
 * a step of a flow, an answer in a side chat. The large runs, with approvals,
 * checks and repairs, are Chat's and Code's own.
 */
import type { MessagePart, AgentToolResult } from "@/lib/agent-core/types";
import { settleParts, snapshotParts } from "@/lib/chat/parts";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import type { ToolDef } from "@/lib/router";
import { postSSE } from "@/lib/sse-client";
import { isConcurrencySafeTool } from "@/lib/tools/spec";
import { runAgentLoop, type LoopMessage, type WireEvent } from "./loop";
import { createRecovery } from "./recovery";
import { followSwaps } from "./swap";
import { THINKING } from "./thinking";

export interface SmallRun {
  messages: LoopMessage[];
  modelId: string;
  headers: Record<string, string>;
  toolDefs: ToolDef[];
  runTool: (name: string, args: string, callId: string) => Promise<AgentToolResult>;
  rounds: number;
  signal: AbortSignal;
  onParts: (parts: MessagePart[], text: string) => void;
  onNote: (note?: string) => void;
}

export interface SmallRunResult {
  text: string;
  parts: MessagePart[];
  /** Who answered, which may not be who was asked. */
  model: string;
  error?: string;
}

/** Throws only when it is stopped. */
export async function smallRun(o: SmallRun): Promise<SmallRunResult> {
  const env = await getRouteEnv().catch(() => null);
  const { signal } = o;
  const model = createRecovery({ modelId: o.modelId, signal, fallbacks: () => fallbackModelsFor(o.modelId, env) });
  const follow = followSwaps(model, { onWaiting: o.onNote, onSwap: () => o.onNote(undefined) });
  const parts: MessagePart[] = [];
  let error: string | undefined;
  let text = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      o.onParts(snapshotParts(parts), text);
    }, 60);
  };
  try {
    const done = await runAgentLoop(
      o.messages,
      {
        toolDefs: o.toolDefs,
        maxRounds: o.rounds,
        stream: (messages, tools) =>
          postSSE<WireEvent>("/api/v1/router/chat", { modelId: model.modelId, messages, tools, freeSwap: true, thinkingTokens: THINKING.step }, signal, o.headers),
        recover: model.recover,
        maxNudges: 1,
        runTool: o.runTool,
        isConcurrencySafe: isConcurrencySafeTool,
        signal,
        parts,
      },
      (ev) => {
        follow(ev);
        if (ev.type === "text") text = ev.content;
        else if (ev.type === "text_reset") text = "";
        else if (ev.type === "text_rewind") text = ev.content;
        else if (ev.type === "error") error = ev.message;
        draw();
      },
    );
    return { text: done.content, parts: settleParts(parts), model: model.modelId, error: done.errored ? (error ?? "The model did not finish.") : undefined };
  } finally {
    clearTimeout(timer);
  }
}
