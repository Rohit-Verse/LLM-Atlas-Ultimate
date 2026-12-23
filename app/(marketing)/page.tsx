import { Hero } from "@/components/landing/hero";
import { ProofStrip, type ProofStats } from "@/components/landing/proof-strip";
import { EcosystemMap } from "@/components/landing/ecosystem-map";
import { FeatureSections } from "@/components/landing/feature-sections";
import { OpenSource } from "@/components/landing/open-source";
import { Architecture } from "@/components/landing/architecture";
import { SocialProof, type CoverageData } from "@/components/landing/social-proof";
import { ClosingCTA } from "@/components/landing/closing-cta";
import { Pricing } from "@/components/landing/pricing";
import { checkoutEnabled } from "@/lib/billing/checkout";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { modelAvailability } from "@/lib/catalog/availability";
import { isSelectable } from "@/lib/catalog";
import { BENCHMARKS } from "@/lib/catalog/benchmarks";
import { PROVIDER_LIST } from "@/lib/catalog/providers";
import { brandDepth, heroLabels } from "@/lib/catalog/hero-labels";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { routeEnv } from "@/lib/router";

// The hero and proof strip used to hardcode invented numbers — "195 models",
// "13 providers" — while the catalog actually held 97. They now read the live
// snapshot at build/revalidation time.
//
// ISR rather than a client fetch: the page stays statically served (no LCP cost,
// no request waterfall). Hourly, not daily: each regeneration is a cache hit on
// the snapshot, and it is also what schedules the catalog sync once the
// snapshot is stale (see `getCatalogSnapshot`). A finished sync revalidates "/"
// directly too (`performSync`), so new models reach the hero without waiting.
export const revalidate = 3_600;

export default async function LandingPage() {
  const snapshot = await getCatalogSnapshot();
  const env = routeEnv();

  const selectable = snapshot.models.filter(isSelectable);
  const brands = new Set(selectable.map((m) => m.provider));
  // "Free to run" is deliberately the *runnable* count, not the catalog-wide
  // `stats.free` tier: it is a promise made to a visitor, so it has to mean the
  // models this deployment's keys can actually serve today.
  const free = selectable.filter((m) => modelAvailability(m, env).kind === "free").length;

  const stats: ProofStats = {
    models: selectable.length,
    brands: brands.size,
    free,
    benchmarks: snapshot.stats.benchmarks,
  };

  // The constellation names the newest release of each major lab in the live
  // catalog. It used to sort on the hand-curated `trending` flag, which nobody
  // updates, so the hero kept advertising models from the year before while
  // the sync had already found this week's releases.
  const labels = heroLabels(snapshot.models);

  // Coverage replaces the invented GitHub stats and testimonials that used to
  // sit here. Every figure is read off the same snapshot the rest of the page
  // uses, so the section cannot outrun what the catalog holds.
  const coverage: CoverageData = {
    brands: [...brands].sort((a, b) => a.localeCompare(b)),
    providers: PROVIDER_LIST.map((p) => p.name),
    benchmarks: BENCHMARKS.map((b) => b.label),
    modelCount: selectable.length,
    byok: snapshot.stats.byok,
    openWeights: selectable.filter((m) => m.license === "open").length,
    upcoming: snapshot.stats.upcoming,
    brandDepth: brandDepth(selectable),
    syncedAt: snapshot.syncedAt,
  };

  return (
    <>
      <Hero labels={labels.length >= 6 ? labels : undefined} />
      <ProofStrip stats={stats} />
      <EcosystemMap />
      <FeatureSections />
      <OpenSource />
      <Architecture />
      <SocialProof coverage={coverage} />
      {/* Only on deployments that sell plans; a self-hosted install has nothing to price. */}
      {pricingPageEnabled() && <Pricing checkout={checkoutEnabled()} />}
      <ClosingCTA />
    </>
  );
}
