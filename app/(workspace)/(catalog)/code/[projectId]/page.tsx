import { Suspense } from "react";
import { CodeWorkspace } from "@/components/code/workspace";

export default async function CodeProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <Suspense>
      <CodeWorkspace projectId={decodeURIComponent(projectId)} />
    </Suspense>
  );
}
