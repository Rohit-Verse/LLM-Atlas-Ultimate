/**
 * One search of the web, for every route that needs one.
 *
 * In this order: the service the person chose with their own key; the one the
 * owner of this Atlas pays for; the built-in search; and when that does not
 * answer, the open sources. A search that was refused says so. Told "no results",
 * a model asks the same thing in other words until its rounds are gone.
 */
import type { WebSource } from "@/lib/chat/types";
import { RateLimiter } from "@/lib/compare/rate-limit";
import { askOpenSources } from "./open-sources";
import { providerById, type SearchProvider, type SearchProviderId } from "./providers";

export interface WebAnswer {
  sources: WebSource[];
  /** Why nothing came back, when other words will not help. */
  error?: string;
  /** Where these come from, when that is less than the whole web. */
  note?: string;
}

/** Everybody but those with a key of their own shares what the server has. */
export const searchLimiter = new RateLimiter({ capacity: 80, windowMs: 5 * 60_000 });

const TIMEOUT_MS = 9_000;
/** After the built-in search has refused, it is left alone for this long. */
const REST_MS = 10 * 60_000;
let restUntil = 0;

/** Only for tests: as if nothing had been refused yet. */
export const forgetRefusals = () => void (restUntil = 0);

type Env = Record<string, string | undefined>;

const OWNER_KEYS: [SearchProviderId, string][] = [
  ["brave", "BRAVE_SEARCH_API_KEY"],
  ["tavily", "TAVILY_API_KEY"],
  ["exa", "EXA_API_KEY"],
];

/** The search the owner of this Atlas has set up for everybody. */
export function ownerSearch(env: Env = process.env): { id: SearchProviderId; key: string } | null {
  for (const [id, name] of OWNER_KEYS) {
    const key = env[name]?.trim();
    if (key) return { id, key };
  }
  return null;
}

/**
 * Whether a page meant to list results is something else: a check that the
 * reader is a person, or a notice. It comes with a status that counts as fine.
 */
export function isRefusal(status: number, html: string): boolean {
  if (status === 202) return true;
  return html.length > 2_000 && !/no-results|no results/i.test(html);
}

async function ask(p: SearchProvider, query: string, count: number, key: string | undefined, fetcher: typeof fetch): Promise<WebSource[]> {
  const spec = p.request(query, count, key);
  let res: Response;
  let raw: unknown;
  try {
    res = await fetcher(spec.url, { method: spec.method, headers: spec.headers, body: spec.body, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    raw = res.ok ? (spec.html ? await res.text() : await res.json()) : null;
  } catch {
    throw new Error(`${p.label} did not respond.`);
  }
  // The status, never the body: it can repeat the question, and sometimes the key.
  if (res.status === 401 || res.status === 403) throw new Error(`${p.label} did not accept the key.`);
  if (res.status === 429) throw new Error(`${p.label} has reached its limit for now.`);
  if (!res.ok) throw new Error(`${p.label} returned HTTP ${res.status}.`);
  const sources = p.parse(raw, count);
  if (spec.html && !sources.length && isRefusal(res.status, String(raw))) throw new Error(`${p.label} is not answering right now.`);
  return sources;
}

const said = (e: unknown) => (e instanceof Error ? e.message : "The search did not work.");
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

export async function searchTheWeb(
  query: string,
  count: number,
  opts: { provider?: string; key?: string; env?: Env; fetcher?: typeof fetch; now?: number } = {},
): Promise<WebAnswer> {
  const { key, env = process.env, fetcher = fetch, now = Date.now() } = opts;
  const chosen = providerById(opts.provider);

  if (chosen.needsKey) {
    if (!key) return { sources: [], error: `${chosen.label} needs a key. Add it in Settings, under Web search.` };
    // Their own choice. Nothing stands in for it unasked.
    try {
      return { sources: await ask(chosen, query, count, key, fetcher) };
    } catch (e) {
      return { sources: [], error: said(e) };
    }
  }

  const owner = ownerSearch(env);
  if (owner) {
    try {
      return { sources: await ask(providerById(owner.id), query, count, owner.key, fetcher) };
    } catch {
      // A spent allowance is the owner's to know about, not a reason to find nothing.
    }
  }

  if (now >= restUntil) {
    try {
      return { sources: await ask(chosen, query, count, undefined, fetcher) };
    } catch {
      restUntil = now + REST_MS;
    }
  }

  const open = await askOpenSources(query, count, fetcher, now);
  if (open.sources.length) {
    return { sources: open.sources, note: `The general web search is not answering right now. These come from ${listed(open.from)} only.` };
  }
  return { sources: [], error: "The general web search is not answering right now, and Wikipedia and the other open sources have nothing on this." };
}
