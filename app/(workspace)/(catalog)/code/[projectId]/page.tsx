import type { Metadata } from "next";
import { CodeClient } from "@/components/code/code-client";

export const metadata: Metadata = {
  title: "Atlas Code",
};

export default async function CodeProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <CodeClient projectId={decodeURIComponent(projectId)} />;
}
