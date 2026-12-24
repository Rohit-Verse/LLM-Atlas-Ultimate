import type { Metadata } from "next";
import { CostClient } from "@/components/cost/cost-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Cost",
  description: "What a month of questions would cost with each model at today's prices, and which one does nearly the same for less.",
};

export default async function CostPage({ searchParams }: { searchParams: Promise<{ model?: string }> }) {
  const { model } = await searchParams;
  return (
    <Root>
      <CostClient initialModelId={model} />
    </Root>
  );
}
