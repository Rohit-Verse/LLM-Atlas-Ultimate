import type { Metadata } from "next";
import { PracticePage } from "@/components/learn/practice-page";
import { Root } from "@/components/page/root";

export const metadata: Metadata = { title: "Practice", description: "Short questions about the lessons you have read, the ones you got wrong first." };

export default function LearnPracticePage() {
  return (
    <Root>
      <PracticePage />
    </Root>
  );
}
