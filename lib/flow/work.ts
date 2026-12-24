/**
 * One step of a flow, done by a model on the shared agent core.
 *
 * Loaded when a flow first runs: the engine and its tools are no part of what
 * opening the page costs.
 */

import { runAgentLoop, type WireEvent } from "@/lib/agent-core/loop";
import { withGate } from "@/lib/agent-core/gate";
import { createRecovery } from "@/lib/agent-core/recovery";
import { followSwaps } from "@/lib/agent-core/swap";
import { THINKING } from "@/lib/agent-core/thinking";
import { todayLine } from "@/lib/agent-core/today";
import type { MessagePart } from "@/lib/agent-core/types";
import { defaultAgentModel } from "@/lib/catalog/defaults";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { pythonFor } from "@/lib/chat/exec/runtime";
import { settleParts, snapshotParts } from "@/lib/chat/parts";
import { executeTool, toolDefsFor } from "@/lib/chat/tools";
import { atlasGraph } from "@/lib/graph/atlas-graph";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import { loadNews } from "@/lib/news/client-corpus";
import { readPage, searchFromHere } from "@/lib/research/client";
import { postSSE } from "@/lib/sse-client";
import { isConcurrencySafeTool, needsApproval } from "@/lib/tools/spec";
import type { FlowStep } from "./graph";
import type { StepInput, Work } from "./run";

const ROUNDS = 10;

/** Python runs apart from everything else in the browser, and was turned on for the step. */
const may = (name: string) => name === "run_python" || !needsApproval(name);

/** What the model is told. The person's own instruction comes last, where it counts most. */
export function promptFor(step: FlowStep, inputs: StepInput[], objections?: string): { system: string; user: string } {
  const check = step.kind === "check";
  const system = [
    `You are "${step.title}", one step in a chain. Do only what your instruction says. The other steps are not your job.`,
    check
      ? 'You check the work of the steps before you. Start with the single word APPROVED or REDO. After REDO, say in at most three short points what must change. After APPROVED, say in one sentence why. Do not ask for more than the instruction does, and do not write the work again.'
      : "Give only the result, ready to be read by the next step or by a person. No preamble, no closing remark, and nothing about steps or instructions.",
    step.can?.length ? "Facts come from your tools, never from memory. If a tool finds nothing, say so." : "",
    todayLine(),
  ];
  const user = [
    ...inputs.map((i) => (i.asked ? `The person asked:\n${i.text}` : `From "${i.title}":\n${i.text}`)),
    objections ? `Your last version was sent back for these reasons:\n${objections}` : "",
    `Your instruction:\n${step.text.trim() || (check ? "The work must answer what was asked, and be correct." : "Do what was asked.")}`,
  ];
  return { system: system.filter(Boolean).join("\n\n"), user: user.filter(Boolean).join("\n\n---\n\n") };
}

export function workWith(headers: Record<string, string>): Work {
  return async (step, inputs, { signal, objections, onParts, onNote }) => {
    const env = await getRouteEnv();
    const modelId = step.model || defaultAgentModel();
    const can = new Set(step.kind === "check" ? [] : step.can);
    // Nobody is asked anything while a flow runs, so nothing is offered that would have to ask.
    const toolDefs = can.size
      ? toolDefsFor({
          webSearch: can.has("web"),
          atlasTools: can.has("atlas"),
          codeExecution: can.has("python"),
          hasProject: false,
          memory: false,
          hasSkills: false,
          github: false,
          hasFiles: false,
          buildMode: false,
          hasFoldedContext: false,
          subagents: false,
        }).filter((t) => may(t.function.name))
      : [];
    const exec = can.has("python") ? await pythonFor("flow") : undefined;
    const model = createRecovery({ modelId, signal, fallbacks: () => fallbackModelsFor(modelId, env) });
    const follow = followSwaps(model, { onWaiting: onNote, onSwap: () => onNote(undefined) });
    const { system, user } = promptFor(step, inputs, objections);
    const parts: MessagePart[] = [];
    let error: string | undefined;
    let text = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        onParts(snapshotParts(parts), text);
      }, 60);
    };
    try {
      const done = await runAgentLoop(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        {
          toolDefs,
          maxRounds: ROUNDS,
          stream: (messages, tools) =>
            postSSE<WireEvent>("/api/v1/router/chat", { modelId: model.modelId, messages, tools, freeSwap: true, thinkingTokens: THINKING.step }, signal, headers),
          recover: model.recover,
          maxNudges: 1,
          runTool: withGate(
            (name, args) =>
              executeTool(name, args, {
                signal,
                search: searchFromHere,
                fetchPage: readPage,
                exec,
                atlas: { graph: () => atlasGraph(), news: loadNews, routeEnv: env },
              }),
            { decide: (name) => (may(name) ? "allow" : "deny"), signal },
          ),
          isConcurrencySafe: isConcurrencySafeTool,
          signal,
          parts,
        },
        (ev) => {
          follow(ev);
          if (ev.type === "text") text = ev.content;
          else if (ev.type === "text_reset") text = "";
          else if (ev.type === "error") error = ev.message;
          draw();
        },
      );
      return { text: done.content, parts: settleParts(parts), model: model.modelId, error: done.errored ? (error ?? "The model did not finish.") : undefined };
    } finally {
      clearTimeout(timer);
    }
  };
}
