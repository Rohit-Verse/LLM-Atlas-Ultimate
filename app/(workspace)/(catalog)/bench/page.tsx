import type { Metadata } from "next";
import { BenchClient } from "@/components/bench/bench-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Bench",
  description: "Ask several models your own questions, see which gets them right and how long each takes, and keep the results.",
};

export default function BenchPage() {
  return (
    <Root>
      <BenchClient />
    </Root>
  );
}
