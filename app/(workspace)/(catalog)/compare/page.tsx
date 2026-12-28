import type { Metadata } from "next";
import { CompareClientFromAddress } from "@/components/compare/compare-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Compare",
  description: "Ask several AI models the same question, read the answers side by side, and see who said what.",
};

export default function ComparePage() {
  return (
    <Root>
      <CompareClientFromAddress />
    </Root>
  );
}
