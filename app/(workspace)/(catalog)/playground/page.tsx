import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { PlaygroundClient } from "@/components/playground/playground-client";

export const metadata: Metadata = {
  title: "Playground",
  description: "Try instructions and settings against several models at once, compare the answers, and take the code.",
};

export default async function PlaygroundPage({ searchParams }: { searchParams: Promise<{ prompt?: string }> }) {
  const { prompt } = await searchParams;
  return (
    <Root>
      <PlaygroundClient initialPrompt={prompt} />
    </Root>
  );
}
