import type { Metadata } from "next";
import { CompareClient } from "@/components/compare/compare-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Compare",
  description: "Ask several AI models the same question, read the answers side by side, and see who said what.",
};

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ models?: string; session?: string }> }) {
  const { models, session } = await searchParams;
  return (
    <Root>
      <CompareClient initialIds={models?.split(",").map((s) => s.trim()).filter(Boolean)} sessionId={session} />
    </Root>
  );
}
