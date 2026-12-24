import type { Metadata } from "next";
import { CoursePage } from "@/components/learn/course-page";
import { Root } from "@/components/page/root";
import { TRACKS } from "@/lib/learn/curriculum";
import { outline } from "@/lib/learn/outline";

export const metadata: Metadata = {
  title: "Learn",
  description: "How language models work and how to build with them: short lessons with things to try, exercises that are marked, and a certificate.",
};

export default function LearnPage() {
  return (
    <Root>
      <CoursePage parts={outline(TRACKS)} />
    </Root>
  );
}
