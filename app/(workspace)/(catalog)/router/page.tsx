import type { Metadata } from "next";
import { ApiClient } from "@/components/api-page/api-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "API",
  description: "One address for every model, with code to copy, a request you can watch, and your own keys.",
};

export default function ApiPage() {
  return (
    <Root>
      <ApiClient />
    </Root>
  );
}
