import type { Metadata } from "next";
import { ModelsClientFromAddress } from "@/components/models/models-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Models",
  description: "Every language model by price and by independent score: a map, a list, and how the best score rose over time.",
};

export default function ModelsPage() {
  return (
    <Root>
      <ModelsClientFromAddress />
    </Root>
  );
}
