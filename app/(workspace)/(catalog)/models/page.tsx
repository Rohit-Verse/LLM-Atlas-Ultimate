import type { Metadata } from "next";
import { ModelsClient } from "@/components/models/models-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Models",
  description: "Every language model by price and by independent score: a map, a list, and how the best score rose over time.",
};

export default async function ModelsPage({ searchParams }: { searchParams: Promise<{ access?: string }> }) {
  const { access } = await searchParams;
  return (
    <Root>
      <ModelsClient access={access === "free" || access === "byok" ? access : undefined} />
    </Root>
  );
}
