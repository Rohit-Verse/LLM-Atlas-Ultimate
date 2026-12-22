import { NextRequest } from "next/server";
import { frameableFrom } from "@/lib/browser/address";
import { guardedFetch } from "@/lib/web/guarded-fetch";
import { htmlTitle } from "@/lib/web/html-to-markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Atlas browser's pre-flight for a web page: may it be shown in a frame?
 *
 * A page that refuses embedding (`X-Frame-Options`, CSP `frame-ancestors`)
 * renders inside an iframe as a blank box or the browser's own error page, and
 * no script on the embedding side can tell — the load event fires either way.
 * So the server asks first and the browser shows a reader view for refusals
 * instead of nothing.
 *
 * Reads the headers and at most 64 KB of the body (for the title), behind the
 * same per-hop SSRF guard as `/api/v1/fetch`. Pages on the user's own machine
 * never come here: the server refuses private addresses, and the browser
 * frames those directly since they are the user's own.
 */

const TIMEOUT_MS = 8_000;
const TITLE_BYTES = 64 * 1024;

function bad(error: string, status = 400) {
  return Response.json({ error }, { status });
}

async function readHead(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  try {
    while (total < TITLE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (/<\/title>/i.test(text)) break;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return text;
}

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return bad("Body must be JSON.");
  }
  const target = (raw as { url?: unknown })?.url;
  if (typeof target !== "string" || !target.trim()) return bad("url is required");

  const fetched = await guardedFetch(target, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!fetched.ok) return bad(fetched.error, fetched.status);
  const { res, url } = fetched;

  const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const frameable = frameableFrom({
    xFrameOptions: res.headers.get("x-frame-options"),
    csp: res.headers.get("content-security-policy"),
  });
  const isHtml = /text\/html|application\/xhtml/.test(contentType);
  let title = "";
  if (isHtml) {
    try {
      title = htmlTitle(await readHead(res));
    } catch {
      /* a title is a nicety */
    }
  } else {
    void res.body?.cancel().catch(() => {});
  }

  return Response.json({
    url,
    status: res.status,
    ok: res.ok,
    contentType,
    frameable,
    title,
  });
}
