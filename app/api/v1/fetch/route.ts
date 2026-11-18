import { lookup } from "node:dns/promises";
import { NextRequest } from "next/server";
import { addressesArePublic, guardWebUrl } from "@/lib/mcp/url-guard";
import { htmlTitle, htmlToMarkdown } from "@/lib/web/html-to-markdown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read one web page for the `web_fetch` tool, as markdown.
 *
 * The server makes the request, so this is a server-side request forgery
 * primitive unless it refuses: every hop — the first URL and every redirect —
 * passes `guardWebUrl` and has every DNS answer checked public before it is
 * fetched. Redirects are therefore followed by hand rather than by `fetch`.
 * The remaining hole is DNS rebinding between the check and the connect,
 * recorded in `lib/mcp/url-guard.ts`.
 *
 * Bounded three ways: 15 seconds in all, 3 MB read off the wire, and only text
 * types (HTML, plain text, markdown, JSON, XML). A PDF or an image is refused
 * with a sentence the model can relay, not a megabyte of binary.
 */

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function bad(error: string, status = 400) {
  return Response.json({ error }, { status });
}

async function readCapped(res: Response): Promise<{ text: string; truncated: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { text: "", truncated: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      chunks.push(value.subarray(0, value.byteLength - (total - MAX_BYTES)));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const charset = res.headers.get("content-type")?.match(/charset=([\w-]+)/i)?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return { text: decoder.decode(bytes), truncated };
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

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let current = target.trim();
  let res: Response | null = null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const guard = guardWebUrl(current);
      if (!guard.ok || !guard.url) return bad(guard.reason ?? "Refused");
      try {
        const records = await lookup(guard.url.hostname, { all: true });
        if (!addressesArePublic(records.map((r) => r.address))) {
          return bad("That host resolves to a private or loopback address.");
        }
      } catch {
        return bad(`Could not resolve ${guard.url.hostname}.`, 502);
      }
      res = await fetch(guard.url, {
        redirect: "manual",
        signal,
        cache: "no-store",
        headers: {
          // A plain browser-like request. Some sites refuse anything that
          // admits to being a bot; the request is one user's, made on demand.
          "user-agent":
            "Mozilla/5.0 (compatible; AtlasFetch/1.0; +https://github.com) AppleWebKit/537.36 (KHTML, like Gecko)",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, guard.url).toString();
        res = null;
        continue;
      }
      current = guard.url.toString();
      break;
    }
  } catch (e) {
    const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
    return bad(timedOut ? "The page took longer than 15 seconds to answer." : "The page could not be reached.", 502);
  }
  if (!res) return bad("Too many redirects.", 502);
  if (!res.ok) return bad(`The page answered ${res.status} ${res.statusText}`.trim(), 502);

  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  const isHtml = /text\/html|application\/xhtml/.test(type);
  const isText = isHtml || /^text\/|json|xml|markdown/.test(type) || type === "";
  if (!isText) {
    return bad(`That URL is a file of type ${type.split(";")[0]}, which cannot be read as text.`, 415);
  }

  let body: { text: string; truncated: boolean };
  try {
    body = await readCapped(res);
  } catch {
    return bad("The page stopped sending before it finished.", 502);
  }
  const title = isHtml ? htmlTitle(body.text) : "";
  const content = isHtml ? htmlToMarkdown(body.text, current) : body.text.trim();
  return Response.json({
    url: current,
    title,
    contentType: type.split(";")[0] || "text/plain",
    content,
    truncated: body.truncated,
  });
}
