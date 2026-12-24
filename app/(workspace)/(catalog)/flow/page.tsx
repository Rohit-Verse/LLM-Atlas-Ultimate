import type { Metadata } from "next";
import { FlowClient } from "@/components/flow/flow-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Flow",
  description: "Join steps that each do one thing, run them for real with free models, and read what every step made.",
};

export default function FlowPage() {
  return (
    <Root>
      <FlowClient />
    </Root>
  );
}
