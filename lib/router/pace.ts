import type { ModelRoute } from "@/lib/catalog/types";
import { parseRetryAfter } from "@/lib/quota/headers";

/**
 * Which routes have lately let somebody down, and how.
 *
 * An agent makes one request per step. Without a memory, a route that needs a
 * minute to start costs its seconds of patience again on every step, and a
 * route that answers 404 is dialled again every time.
 *
 * In memory and per server on purpose: forgetting is harmless, it costs one
 * more wait. Nothing here decides whether a route exists. The catalogue's own
 * probe does that.
 */

/** `slow`: silent past its patience. `busy`: refused for now. `gone`: does not serve this model. */
export type Trouble = "slow" | "busy" | "gone";

const REMEMBER_MS: Record<Trouble, number> = {
  slow: 5 * 60_000,
  busy: 60_000,
  gone: 30 * 60_000,
};

const seen = new Map<string, { kind: Trouble; until: number }>();

/** A route, and whether it was asked about pictures. Those can fail for days where text works as ever, so each is remembered by itself. */
export type AskedRoute = ModelRoute & { pictures?: boolean };

const keyOf = (r: AskedRoute) => `${r.provider}:${r.model}${r.pictures ? ":pictures" : ""}`;

export function noteTrouble(route: AskedRoute, kind: Trouble, now = Date.now()): void {
  seen.set(keyOf(route), { kind, until: now + REMEMBER_MS[kind] });
}

/** It answered in good time, so whatever was wrong is over. */
export function noteAnswer(route: AskedRoute): void {
  seen.delete(keyOf(route));
}

export function troubleWith(route: AskedRoute, now = Date.now()): Trouble | undefined {
  const hit = seen.get(keyOf(route));
  if (!hit) return undefined;
  if (hit.until > now) return hit.kind;
  seen.delete(keyOf(route));
  return undefined;
}

/** What an HTTP status says about the route, beyond this one request. */
export function troubleFrom(status: number): Trouble | undefined {
  if (status === 404 || status === 410) return "gone";
  if (status === 408 || status === 429 || status >= 500) return "busy";
  return undefined;
}

/** A free model shares its requests with everybody else and soon has one to spare. A host that is down takes longer. */
const FULL_MS = 8_000;
const DOWN_MS = 20_000;
const MOST_BUSY_MS = 40_000;

/** A refusal for the moment. */
export interface Busy {
  /** How long to leave it alone. */
  ms: number;
  /** The host is down, which goes for all its models. */
  down: boolean;
  why: string;
}

/** Which allowance of the whole key is used up, when that is what the refusal says. */
export function spentFrom(status: number | undefined, said: string): "minute" | "day" | undefined {
  if (status !== 429) return undefined;
  if (/per[ -]?day|daily/i.test(said)) return "day";
  return /free-models-per-min/i.test(said) ? "minute" : undefined;
}

/**
 * Whether asking this route again in a moment could help. A free allowance that
 * is used up for the day arrives as the same 429 as one minute's worth.
 */
export function busyFrom(route: ModelRoute, status: number | undefined, said: string, retryAfter: string | null = null, now = Date.now()): Busy | undefined {
  if (!status || troubleFrom(status) !== "busy" || /per[ -]?day|daily/i.test(said)) return undefined;
  const asked = parseRetryAfter(retryAfter, now) ?? 0;
  if (asked > MOST_BUSY_MS) return undefined;
  const down = status >= 500;
  return { ms: Math.max(asked, down ? DOWN_MS : FULL_MS), down, why: down ? `${route.provider} ${said}` : keyOf(route) };
}

/**
 * Who is asked again when everybody was asked in vain, and when.
 *
 * A model at its limit gets two more chances. A host that is down gets one, and
 * refusing that in the same words it has spoken for all its models. `most`
 * requests are spent in all: each comes out of somebody's daily allowance.
 */
export function askAgain<T extends object>(most: number) {
  let line: { item: T; at: number; why: string }[] = [];
  const times = new Map<T, number>();
  let spent = 0;
  return {
    refused(item: T, busy: Busy, now = Date.now()): void {
      const before = times.get(item) ?? 0;
      times.set(item, before + 1);
      if (busy.down && before > 0) line = line.filter((l) => l.why !== busy.why);
      else if (before < 2 && spent < most) line = [...line, { item, at: now + busy.ms, why: busy.why }].sort((a, b) => a.at - b.at);
    },
    /** The one whose time has come. */
    due(now = Date.now()): T | undefined {
      if (!line.length || line[0].at > now) return undefined;
      const { item } = line.shift()!;
      if (++spent >= most) line = [];
      return item;
    },
    /** When the next one is due, if there is one. */
    at: (): number | undefined => line[0]?.at,
    wasRefused: (item: T): boolean => times.has(item),
  };
}

export interface Paced {
  route: AskedRoute;
  /** The model the person chose, as opposed to one standing in for it. */
  chosen: boolean;
}

const LAST: Record<Trouble, number> = { slow: 2, busy: 3, gone: 4 };

/**
 * The order to ask in: healthy routes first, the chosen model before a stand-in.
 *
 * A chosen model that was slow is still asked first, because it is the one the
 * person wants and it may have recovered. It only gets less time to show it.
 */
export function byPace<T extends Paced>(routes: readonly T[], now = Date.now()): T[] {
  const rank = (r: T) => {
    const trouble = troubleWith(r.route, now);
    if (!trouble || (r.chosen && trouble === "slow")) return r.chosen ? 0 : 1;
    return LAST[trouble];
  };
  return routes
    .map((r, i) => ({ r, i, rank: rank(r) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.r);
}

/** Test-only. */
export function forgetTrouble(): void {
  seen.clear();
}
