import { PROVIDERS } from "@/lib/catalog/providers";

/**
 * What OpenRouter itself says about today's free requests on the operator's key.
 *
 * Asking costs none of them. It matters twice: the limit is 50 a day or 1,000,
 * depending on whether credits were ever bought, and requests made elsewhere
 * with the same key count too. The ledger can know neither.
 */
export interface FreeToday {
  used: number;
  limit: number;
}

const FRESH_MS = 60_000;
const PATIENCE_MS = 2_500;

let last: { at: number; said: FreeToday | null } | null = null;

export async function openRouterFreeToday(now = Date.now()): Promise<FreeToday | null> {
  if (last && now >= last.at && now - last.at < FRESH_MS) return last.said;
  const key = process.env[PROVIDERS.openrouter.apiKeyEnv];
  if (!key) return null;
  let said: FreeToday | null = null;
  try {
    const res = await fetch(`${process.env.OPENROUTER_BASE_URL || PROVIDERS.openrouter.defaultBaseUrl}/key`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    const today = res.ok ? (await res.json())?.data?.free_model_daily_requests : null;
    if (typeof today?.used === "number" && typeof today?.limit === "number") said = { used: today.used, limit: today.limit };
  } catch {
    // Not reachable: the ledger's own count stands.
  }
  last = { at: now, said };
  return said;
}

/** What it said is out of date. */
export function forgetOpenRouterFree(): void {
  last = null;
}
