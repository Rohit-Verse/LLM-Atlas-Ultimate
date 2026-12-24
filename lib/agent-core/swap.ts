/**
 * Who is really answering.
 *
 * A request for a free model may be answered by another free one when the first
 * stays silent (`freeSwap` in `lib/router`). This follows that from the events
 * of a run: it says so while the person waits, and keeps the run on the model
 * that answered, so its cost, its limits and its name are the right ones.
 *
 * Shared by Chat, Code and Ask Atlas.
 */
import { getModelById } from "@/lib/catalog";
import { isAutoFreeModel } from "@/lib/catalog/agent-tier";
import type { RecoveryState } from "./recovery";
import type { AgentEvent } from "./types";

export const modelName = (id: string): string => getModelById(id)?.name ?? id;

export interface SwapListener {
  /** One line about the wait. */
  onWaiting?: (text: string) => void;
  /** Another model answered. `text` says why, and is missing when none was chosen (Auto). */
  onSwap?: (info: { from: string; to: string; text?: string }) => void;
}

/** Feed it every event of the run. `model` is the run's own recovery state. */
export function followSwaps(model: RecoveryState, on: SwapListener = {}): (ev: AgentEvent) => void {
  let because: "slow" | "failed" = "failed";
  return (ev) => {
    const from = model.modelId;
    if (ev.type === "asking") {
      const to = modelName(ev.model);
      if (ev.because !== "again") because = ev.because;
      on.onWaiting?.(
        ev.because === "again"
          ? `No free model has answered yet, so ${to} was asked again`
          : isAutoFreeModel(from)
          ? `Still waiting, so ${to} was asked too`
          : because === "slow"
            ? `${modelName(from)} is slow, so ${to} was asked too`
            : `${modelName(from)} did not answer, so ${to} was asked`,
      );
    } else if (ev.type === "meta" && ev.model && ev.model !== from) {
      const to = ev.model;
      model.answeredBy(to);
      on.onSwap?.({
        from,
        to,
        text: isAutoFreeModel(from)
          ? undefined
          : because === "slow"
            ? `${modelName(from)} was slow, so ${modelName(to)} answered`
            : `${modelName(from)} could not answer, so ${modelName(to)} did`,
      });
    }
  };
}
