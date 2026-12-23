import { resolveServableCandidates, type UserKeys } from "@/lib/router";
import { allowanceMessage, checkAllowance, type AllowanceDecision } from "./allowance";
import { TEST_PLAN_COOKIE, type Entitlements } from "./entitlements";
import { resolveEntitlements, testPlanFromCookies } from "./entitlements-server";
import { DEFAULT_PLAN, getPlan, nextPlan, type Plan } from "./plans";

/**
 * The plan check every route runs before calling a model on Atlas's keys.
 *
 * One place and one answer, so Chat, Compare and Learn cannot drift apart: the
 * 402 below is the only shape a spent allowance ever takes, and the one dialog
 * in the shell knows how to read it (`access-notice.ts`).
 *
 * Signed-out callers are the sign-in gate's concern and calls on the caller's
 * own key are never limited, so both pass straight through.
 */

interface GateDeps {
  entitlements?: (userId: string, headers: Headers) => Promise<Entitlements>;
  check?: (userId: string, plan: Plan) => Promise<AllowanceDecision>;
  funded?: (ids: readonly string[], keys: UserKeys) => Promise<Set<string>>;
}

const entitlementsOf = (userId: string, headers: Headers) =>
  resolveEntitlements({ userId, testPlan: testPlanFromCookies(headers.get("cookie"), TEST_PLAN_COOKIE) });

export function planLimitResponse(d: Extract<AllowanceDecision, { ok: false }>, plan: Plan, now = Date.now()): Response {
  return Response.json(
    {
      error: allowanceMessage(d, plan),
      code: "plan_limit",
      limit: d.scope,
      plan: plan.id,
      upgradePlan: nextPlan(plan.id)?.id ?? null,
      resetsAt: new Date(now + d.retryAfterMs).toISOString(),
    },
    // 402 rather than 429: a client that retries a rate limit after a pause
    // would sit there for hours on an allowance only the user can do something about.
    { status: 402, headers: { "cache-control": "no-store" } },
  );
}

/** The 402 for a signed-in caller whose plan has nothing left, or null to go ahead. */
export async function allowanceBlock(
  headers: Headers,
  userId: string | null | undefined,
  deps: GateDeps = {},
): Promise<Response | null> {
  if (!userId) return null;
  const ent = await (deps.entitlements ?? entitlementsOf)(userId, headers);
  if (ent.source === "open") return null;
  const plan = getPlan(ent.planId) ?? DEFAULT_PLAN;
  // A ledger outage must not take the product down; the rate limits still apply.
  const decision = await (deps.check ?? checkAllowance)(userId, plan).catch(() => null);
  return decision && !decision.ok ? planLimitResponse(decision, plan) : null;
}

/** Which of these models would run on the operator's keys. */
export async function operatorFundedModels(modelIds: readonly string[], userKeys: UserKeys): Promise<Set<string>> {
  const funded = new Set<string>();
  await Promise.all(
    [...new Set(modelIds)].map(async (id) => {
      try {
        const candidates = await resolveServableCandidates(id, userKeys);
        if (candidates[0]?.runtime.credential === "operator") funded.add(id);
      } catch {
        // Unroutable: the call itself fails with the proper error, and a call
        // that never runs costs nothing.
      }
    }),
  );
  return funded;
}

export interface PlanGate {
  /** The 402 to return, or null to go ahead. */
  blocked: Response | null;
  /** Whether a model's call would be on the operator's keys. */
  operatorFunded(modelId: string): boolean;
}

/** `allowanceBlock` for routes that have not worked out their own model route yet. */
export async function planGate(
  headers: Headers,
  userId: string | null | undefined,
  modelIds: readonly string[],
  userKeys: UserKeys,
  deps: GateDeps = {},
): Promise<PlanGate> {
  // No account, nothing to meter: skip the routing work entirely.
  if (!userId) return { blocked: null, operatorFunded: () => false };
  const funded = await (deps.funded ?? operatorFundedModels)(modelIds, userKeys);
  return {
    operatorFunded: (id) => funded.has(id),
    blocked: funded.size ? await allowanceBlock(headers, userId, deps) : null,
  };
}
