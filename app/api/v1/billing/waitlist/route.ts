import { NextRequest } from "next/server";
import { RateLimiter, callerKey } from "@/lib/compare/rate-limit";
import { createSupabaseWaitlistStore, joinWaitlist } from "@/lib/billing/waitlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/billing/waitlist { email, planId, interval?, currency? }
 *
 * Records interest in a paid plan while prices are unconfirmed. 404 when the
 * pricing page is off, 400 on a bad email or plan, 503 when there is no
 * database to keep it in. A small per-caller limit stops it being used to
 * fill the table; it is a mitigation, not authentication (see rate-limit.ts).
 */
const limiter = new RateLimiter({ capacity: 5, windowMs: 10 * 60 * 1000 });

export async function POST(req: NextRequest) {
  const decision = limiter.check(callerKey(req.headers), 1);
  if (!decision.ok) {
    return Response.json(
      { error: "Too many attempts. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)) } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const result = await joinWaitlist(body, createSupabaseWaitlistStore());
  return Response.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}
