import { accountSummary } from "@/lib/billing/account";
import { TEST_PLAN_COOKIE } from "@/lib/billing/entitlements";
import { testPlanFromCookies } from "@/lib/billing/entitlements-server";
import { getSessionUser } from "@/lib/auth/session";
import { authRequiredResponse } from "@/lib/auth/api-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/account/usage: the signed-in user's plan, allowance and subscription. */
export async function GET(req: Request) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return authRequiredResponse(false);
  try {
    return Response.json(await accountSummary(user.id, {
      testPlan: testPlanFromCookies(req.headers.get("cookie"), TEST_PLAN_COOKIE),
    }), { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not load your usage." }, { status: 503 });
  }
}
