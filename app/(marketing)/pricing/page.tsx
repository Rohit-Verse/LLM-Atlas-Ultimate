import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Plans } from "@/components/pricing/plans";
import { PlanTable } from "@/components/pricing/pricing-table";
import { checkoutEnabled } from "@/lib/billing/checkout";
import { pricingPageEnabled } from "@/lib/billing/plans";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Plans for LLM Atlas: learn, research and build with every major model.",
};

// Built ahead, and again now and then: checkout is switched on by env, not at build time.
export const revalidate = 600;

// Off unless the deployment sells plans. A self-hosted install has nothing to
// sell, so the route simply does not exist there.
export default function PricingPage() {
  if (!pricingPageEnabled()) notFound();
  return (
    <div className="mx-auto max-w-[70rem] px-4 pb-20 pt-10 sm:px-8 md:pt-16">
      <Plans
        checkout={checkoutEnabled()}
        heading={
          <>
            <h1 className="font-display text-display-sm text-balance">Start free. Pay when you need more.</h1>
            <p className="mt-3 max-w-[52ch] text-pretty text-lg text-soft">Chat, Code, Compare and Learn are in every plan. The bigger ones add usage, stronger models and deep research.</p>
          </>
        }
      />
      <h2 className="mb-3 mt-16 text-lg font-semibold">Plan by plan</h2>
      <PlanTable />
    </div>
  );
}
