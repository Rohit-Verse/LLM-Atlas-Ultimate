import { NextRequest } from "next/server";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import type { CatalogSnapshot } from "@/lib/catalog/snapshot";
import { homeModels } from "@/lib/home/data";

export const runtime = "nodejs";
// Reads a runtime snapshot that changes daily; never prerender it.
export const dynamic = "force-dynamic";

/**
 * The model catalog as one snapshot.
 *
 * The client read path for the two shell widgets that render after hydration
 * (`model-switcher-body`, `command-palette-models`). Catalog *pages* never call
 * this — they receive the snapshot as a server prop, so they pay no request at
 * all.
 *
 * `?fields=stats` returns just the headline counts, for callers that want the
 * numbers without ~400 models. `?fields=relief` returns the few things the 3D map
 * draws of each rated model.
 */
export async function GET(req: NextRequest) {
  const snapshot = await getCatalogSnapshot();
  const { searchParams } = new URL(req.url);

  if (searchParams.get("fields") === "stats") {
    return Response.json(
      {
        version: snapshot.version,
        syncedAt: snapshot.syncedAt,
        origin: snapshot.origin,
        stats: snapshot.stats,
      },
      { headers: cacheHeaders(snapshot, "stats") },
    );
  }

  if (searchParams.get("fields") === "relief") {
    const models = homeModels(snapshot.models).map(({ id, name, score, price, date }) => ({ id, name, score, price: Math.round(price * 1000) / 1000, date }));
    return Response.json({ version: snapshot.version, models }, { headers: cacheHeaders(snapshot, "relief") });
  }

  // The version is a content hash, so a conditional request costs one hash
  // comparison instead of ~40 KB on the wire.
  const etag = `"${snapshot.version}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: cacheHeaders(snapshot) });
  }

  return Response.json(snapshot, { headers: cacheHeaders(snapshot) });
}

function cacheHeaders({ version, origin }: Pick<CatalogSnapshot, "version" | "origin">, suffix = ""): Record<string, string> {
  return {
    ETag: `"${version}${suffix ? `-${suffix}` : ""}"`,
    // Revalidate with the origin every time, but let a CDN keep serving the last
    // copy for an hour and refresh behind the request. Never the list in the
    // bundle: it is what a new server says in its first seconds, and kept it would
    // stand in for today's.
    "Cache-Control": origin === "baseline" ? "no-store" : "public, max-age=0, s-maxage=3600, stale-while-revalidate=604800",
  };
}
