import { NextRequest } from "next/server";
import { guardApi } from "@/lib/auth/api-guard";
import { callerKey } from "@/lib/compare/rate-limit";
import { searchLimiter, searchTheWeb } from "@/lib/research/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Web search (§4.6). Who is asked, and what stands in when they do not answer,
 * is decided in `lib/research/search.ts`.
 *
 * A key of the person's own arrives with each request in `x-search-key`, is
 * passed on once, and is never stored, logged or repeated: the same rule as for
 * model keys (§1.3).
 *
 * A search that fails never fails the turn. It comes back as `{ sources: [],
 * error }`, since an answer without sources can still say so.
 */

interface Body {
  query?: string;
  count?: number;
  provider?: string;
}

export async function POST(req: NextRequest) {
  const access = await guardApi(req, { userKeyHeaders: ["x-search-key"] });
  if (!access.ok) return access.response;

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const query = String(body.query ?? "").trim().slice(0, 400);
  const count = Math.min(10, Math.max(1, Number(body.count) || 5));
  if (!query) return Response.json({ sources: [] });

  const key = req.headers.get("x-search-key")?.trim() || undefined;
  if (!key) {
    const allowed = searchLimiter.check(callerKey(req.headers), 1);
    if (!allowed.ok) {
      return Response.json({ sources: [], error: `That is a lot of searches in a short time. More in ${Math.ceil(allowed.retryAfterMs / 1000)} seconds.` });
    }
  }
  return Response.json(await searchTheWeb(query, count, { provider: body.provider, key }));
}
