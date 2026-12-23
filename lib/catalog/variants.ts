import { computeCatalogStats } from "./stats";
import type { CatalogSnapshot } from "./snapshot";
import { isDeniedAtlasId } from "./sync/denylist";
import { fnv1a, isSideListing, plainName, stripVariant, withoutSize } from "./sync/normalize";
import type { CatalogModel, ModelRoute } from "./types";

/**
 * One row per model.
 *
 * Providers list the same weights several times over: `:batch` answers hours
 * later at half the price, `:tee` runs in a sealed machine, `~…-latest` is a
 * name that moves to whatever is newest, and NVIDIA adds the size to the names
 * of its own models. Counted as models, those made the catalogue a third bigger
 * than it is and gave pickers three rows for one choice.
 *
 * The sync no longer creates such rows. This takes them out of a catalogue that
 * was saved before, when it is loaded, so that the next sync does not see a
 * third of its models vanish at once and reject the result as a broken answer.
 */
const done = new WeakMap<object, CatalogSnapshot>();

const keyOf = (r: ModelRoute) => `${r.provider}:${r.model}`;
const moves = (m: CatalogModel) => m.routes.length > 0 && m.routes.every((r) => r.model.startsWith("~"));
/** A real model that was filed under its moving name: "Gemini Helium Latest". */
const REDIRECT = /^this model always redirects/i;

export function oneRowPerModel<T extends CatalogSnapshot>(saved: T): T {
  const hit = done.get(saved);
  if (hit) return hit as T;

  const usable = (r: ModelRoute) => !isSideListing(r.model) && !r.model.startsWith("~");
  const rows = saved.models.filter((m) => !moves(m) && !isDeniedAtlasId(m.id, m.routes));

  const owner = new Map<string, CatalogModel>();
  for (const m of rows) for (const r of m.routes) if (usable(r)) owner.set(keyOf(r), m);

  /** The model this row is another listing of, if it is one. */
  const ownerOf = (m: CatalogModel): CatalogModel | undefined => {
    const first = m.routes[0];
    if (!first) return undefined;
    if (m.routes.every((r) => isSideListing(r.model))) return owner.get(`${first.provider}:${stripVariant(first.model)}`);
    if (m.routes.every((r) => r.provider === "nvidia")) {
      const plain = withoutSize(first.model);
      return plain === first.model ? undefined : owner.get(`openrouter:${plain}`);
    }
    return undefined;
  };

  const into = new Map<string, string>();
  const extra = new Map<string, ModelRoute[]>();
  for (const m of rows) {
    const base = ownerOf(m);
    if (!base || base.id === m.id) continue;
    into.set(m.id, base.id);
    extra.set(base.id, [...m.routes.filter(usable), ...(extra.get(base.id) ?? [])]);
  }

  const models = rows
    .filter((m) => !into.has(m.id))
    .map((m) => {
      const routes = [...(extra.get(m.id) ?? []), ...m.routes.filter(usable)];
      const same = routes.length === m.routes.length && routes.every((r, i) => r === m.routes[i]);
      const misfiled = REDIRECT.test(m.blurb);
      const name = plainName(misfiled ? m.name.replace(/ latest$/i, "") : m.name);
      // Unchanged rows keep their identity, which the selectors cache on.
      if (same && name === m.name) return m;
      return { ...m, name, ...(misfiled ? { blurb: "" } : {}), ...(routes.length ? { routes } : {}) };
    });

  const aliases = { ...saved.aliases, ...Object.fromEntries(into) };
  for (const [from, to] of Object.entries(aliases)) if (into.has(to)) aliases[from] = into.get(to)!;

  const unchanged = models.length === saved.models.length && models.every((m, i) => m === saved.models[i]);
  const out = {
    ...saved,
    models: unchanged ? saved.models : models,
    aliases,
    // Recounted every time: an old record may hold the counts of an older app.
    stats: computeCatalogStats(models),
    version: unchanged ? saved.version : fnv1a(JSON.stringify(models)),
  };
  done.set(saved, out);
  done.set(out, out);
  return out;
}
