import { agentGradeFreeModels, isAutoFreeModel } from "./agent-tier";
import { modelAvailability, type RouteEnv } from "./availability";
import { getModelById } from "./index";

/**
 * The models a run may move to when its own stops answering, best first.
 *
 * Only ever from free to free. Someone who picked a model they pay for is told
 * it failed rather than quietly given a lesser one, and nobody is moved onto a
 * model that costs them money.
 */
export function fallbackModelsFor(modelId: string, env: RouteEnv | null): string[] {
  if (!env) return [];
  const model = getModelById(modelId);
  const free = isAutoFreeModel(modelId) || (!!model && modelAvailability(model, env).kind === "free");
  if (!free) return [];
  return agentGradeFreeModels(env)
    .map((m) => m.id)
    .filter((id) => id !== modelId);
}
