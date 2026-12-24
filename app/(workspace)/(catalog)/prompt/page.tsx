import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { PromptClient } from "@/components/prompt/prompt-client";

export const metadata: Metadata = {
  title: "Prompts",
  description: "Saved instructions with blanks to fill, every version kept, ready in Chat and Code.",
};

export default function PromptPage() {
  return (
    <Root>
      <PromptClient />
    </Root>
  );
}
