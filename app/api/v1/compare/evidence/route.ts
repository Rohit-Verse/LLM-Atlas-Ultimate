import { NextRequest } from "next/server";
import { sse, SSE_HEADERS } from "@/lib/router/sse";
import { searchTheWeb } from "@/lib/research/search";
import { gatherEvidence } from "@/lib/compare/evidence";
import { callerKey, compareLimiter } from "@/lib/compare/rate-limit";
import { EMPTY_EVIDENCE, type Depth, type EvidenceEvent } from "@/lib/compare/types";
import type { WebSource } from "@/lib/chat/types";
import { guardApi } from "@/lib/auth/api-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Deep runs four rounds of parallel search. The budget in
 * `lib/compare/evidence.ts` caps the loop at 180 s so this ceiling is a backstop
 * rather than the thing that ends the stage.
 */
export const maxDuration = 300;

const SEARCH_COUNT = 8;

interface Body {
  question: string;
  briefQueries: string[];
  depth: Depth;
  documents?: { name: string; text: string }[];
  /** The search the person chose, per `lib/research/providers.ts`. The built-in one when absent. */
  provider?: string;
}

/**
 * Build the one evidence pack every lane will answer from.
 *
 * Streams round-by-round rather than returning at the end, because Deep can run
 * for minutes and "12 sources across 3 rounds" arriving as it happens is the
 * difference between a progress bar and a spinner.
 *
 * Search runs server-side rather than in the browser: the loop is already
 * server code (`runResearch` + `fanOut`), the scrape backends do not allow
 * cross-origin requests, and BYOK search keys should not be spent from a page.
 */
export async function POST(req: NextRequest) {
  const access = await guardApi(req, { userKeyHeaders: ["x-search-key"] });
  if (!access.ok) return access.response;

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.question?.trim()) {
    return Response.json({ error: "question is required" }, { status: 400 });
  }

  const decision = compareLimiter.check(callerKey(req.headers), 1);
  if (!decision.ok) {
    return Response.json(
      { error: "Too many comparison runs from this address. Try again shortly.", code: "rate_limited" },
      { status: 429, headers: { "retry-after": String(Math.ceil(decision.retryAfterMs / 1000)) } },
    );
  }

  const searchKey = req.headers.get("x-search-key")?.trim() || undefined;

  // Thrown, not swallowed: `runResearch` counts one failure per query, and that
  // count is what tells the person their answers lack sources because the search
  // broke, not because there is little to find.
  const search = async (query: string): Promise<WebSource[]> => {
    const found = await searchTheWeb(query, SEARCH_COUNT, { provider: body.provider, key: searchKey });
    if (found.error && !found.sources.length) throw new Error(found.error);
    return found.sources;
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (e: EvidenceEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(sse(e)));
      };

      try {
        const pack = await gatherEvidence({
          question: body.question,
          briefQueries: Array.isArray(body.briefQueries) ? body.briefQueries : [],
          depth: body.depth ?? "standard",
          documents: body.documents,
          search,
          signal: req.signal,
          onRound: (report) => send({ type: "round", ...report }),
        });
        send({ type: "sources", sources: pack.sources });
        send({ type: "evidence_done", pack });
      } catch (e) {
        // `gatherEvidence` already degrades internally, so reaching here means
        // something outside the loop broke. The run continues without evidence.
        send({ type: "evidence_error", message: (e as Error).message ?? "Research failed." });
        send({ type: "evidence_done", pack: EMPTY_EVIDENCE });
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
