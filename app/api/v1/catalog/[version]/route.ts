import { BASELINE_SNAPSHOT } from "@/lib/catalog/baseline";
import { getCatalogSnapshot } from "@/lib/catalog/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The model list under an address of its own for every version, so that a
 * browser and the servers near it can keep it: it is fetched once, and not with
 * every page. `CatalogScope` asks for the version its page was built with.
 *
 * A page of a new version of Atlas begins with the list in its bundle, and gets
 * that one, also when there is a newer one by now: the two have to agree while
 * React takes over the page. The newer one follows right after
 * (`useCatalogRevalidation`). It is not kept, as its name does not change with
 * what is in it. When this server does not have another version that is asked
 * for, it gives what it has, and nobody keeps that either.
 */
export async function GET(_: Request, { params }: { params: Promise<{ version: string }> }) {
  const [{ version }, now] = await Promise.all([params, getCatalogSnapshot()]);
  const asked = decodeURIComponent(version);
  const snapshot = asked === BASELINE_SNAPSHOT.version ? BASELINE_SNAPSHOT : now;
  const same = snapshot.version === asked && snapshot.origin !== "baseline";
  return Response.json(snapshot, { headers: { "Cache-Control": same ? "public, max-age=86400, s-maxage=2592000" : "no-store" } });
}
