import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { ResultsPage } from "@/components/learn/results-page";

export const metadata: Metadata = { title: "Results", description: "What you have done in the course, your marks, and your certificate." };

export default function LearnResultsPage() {
  return (
    <Root>
      <ResultsPage />
    </Root>
  );
}
