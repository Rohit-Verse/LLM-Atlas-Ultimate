import { NextRequest } from "next/server";
import { guardApi } from "@/lib/auth/api-guard";
import { TEST_PLAN_COOKIE } from "@/lib/billing/entitlements";
import { resolveEntitlements, testPlanFromCookies } from "@/lib/billing/entitlements-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/billing/entitlements → the caller's plan and what it unlocks.
 *
 * Read by the browser to show locks and upgrade prompts. It is a convenience,
 * not the enforcement: routes that spend money check entitlements themselves.
 */
export async function GET(req: NextRequest) {
  const access = await guardApi(req);
  const userId = access.ok ? access.user?.id : null;
  const ent = await resolveEntitlements({
    userId,
    testPlan: testPlanFromCookies(req.headers.get("cookie"), TEST_PLAN_COOKIE),
  });
  return Response.json(ent, { headers: { "cache-control": "private, no-store" } });
}
