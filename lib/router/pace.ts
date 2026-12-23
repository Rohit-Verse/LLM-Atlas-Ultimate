import type { ModelRoute } from "@/lib/catalog/types";

/**
 * Which routes have lately let somebody down, and how.
 *
 * An agent makes one request per step. Without a memory, a route that needs a
 * minute to start costs its ten seconds of patience again on every step, and a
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

const keyOf = (r: ModelRoute) => `${r.provider}:${r.model}`;

export function noteTrouble(route: ModelRoute, kind: Trouble, now = Date.now()): void {
  seen.set(keyOf(route), { kind, until: now + REMEMBER_MS[kind] });
}

/** It answered in good time, so whatever was wrong is over. */
export function noteAnswer(route: ModelRoute): void {
  seen.delete(keyOf(route));
}

export function troubleWith(route: ModelRoute, now = Date.now()): Trouble | undefined {
  const hit = seen.get(keyOf(route));
  if (!hit) return undefined;
  if (hit.until > now) return hit.kind;
  seen.delete(keyOf(route));
  return undefined;
}

/** What an HTTP status says about the route, beyond this one request. */
export function troubleFrom(status: number): Trouble | undefined {
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || status >= 500) return "busy";
  return undefined;
}

export interface Paced {
  route: ModelRoute;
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
