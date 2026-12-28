import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { PlaygroundClientFromAddress } from "@/components/playground/playground-client";

export const metadata: Metadata = {
  title: "Playground",
  description: "Try instructions and settings against several models at once, compare the answers, and take the code.",
};

export default function PlaygroundPage() {
  return (
    <Root>
      <PlaygroundClientFromAddress />
    </Root>
  );
}
