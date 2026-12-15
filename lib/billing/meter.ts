import { costMicroUsd } from "./cost";
import { newIdempotencyKey, recordUsage, type UsageVertical } from "./ledger";

/**
 * The seam between a finished model call and the per-user usage ledger.
 *
 * `ledger.ts` and `cost.ts` shipped with tests and no callers, so nothing was
 * ever written to `usage_events` and every allowance would have read zero.
 * Routes call this once per completed stream; it prices the call from the
 * catalog and records it for the signed-in caller.
 *
 * Anonymous calls are not recorded: there is no account to attribute them to
 * (the operator quota ledger still counts them). Never throws.
 */

const VERTICALS: readonly UsageVertical[] = ["learn", "research", "develop", "create", "agents"];

/** A client-supplied vertical, if it is one the ledger accepts. */
export function parseVertical(raw: unknown, fallback: UsageVertical = "develop"): UsageVertical {
  return typeof raw === "string" && (VERTICALS as readonly string[]).includes(raw) ? (raw as UsageVertical) : fallback;
}

export interface MeteredCall {
  userId: string | null | undefined;
  route: string;
  vertical: UsageVertical;
  modelId: string;
  provider?: string;
  /** Ran on the caller's own key: recorded for history, never charged. */
  byok: boolean;
  usage: { promptTokens?: number; completionTokens?: number; imageTokens?: number } | null;
}

export async function meterCall(call: MeteredCall): Promise<"supabase" | "memory" | "skipped"> {
  if (!call.userId || !call.usage) return "skipped";
  const { promptTokens = 0, completionTokens = 0, imageTokens } = call.usage;
  if (promptTokens <= 0 && completionTokens <= 0) return "skipped";
  try {
    return await recordUsage({
      userId: call.userId,
      route: call.route,
      vertical: call.vertical,
      modelId: call.modelId,
      provider: call.provider,
      inputTokens: promptTokens,
      outputTokens: completionTokens,
      costMicroUsd: costMicroUsd({ modelId: call.modelId, promptTokens, completionTokens, imageTokens }),
      byok: call.byok,
      idempotencyKey: newIdempotencyKey("chat"),
    });
  } catch {
    return "skipped";
  }
}
