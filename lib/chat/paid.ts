import { getModelById } from "@/lib/catalog";
import { modelAvailability } from "@/lib/catalog/availability";
import { routeEnvNow } from "@/lib/hooks/use-route-env";
import { messageCostUsd } from "./cost";

/**
 * What a reply cost the person.
 *
 * A model served on a free route costs them nothing, whatever its list price,
 * so a reply from one shows no price and uses up no money limit. The list price
 * itself is `messageCostUsd`, which plan allowances and comparisons use.
 */
export function paidUsd(
  modelId: string | undefined,
  promptTokens?: number,
  completionTokens?: number,
  imageTokens?: number,
): number {
  const model = modelId ? getModelById(modelId) : undefined;
  const env = routeEnvNow();
  if (model && env && modelAvailability(model, env).kind === "free") return 0;
  return messageCostUsd(modelId, promptTokens, completionTokens, imageTokens);
}
