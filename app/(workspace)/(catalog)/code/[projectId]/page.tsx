import { Suspense } from "react";
import { CodeWorkspace } from "@/components/code/workspace";

/** Built when somebody first asks for one, and kept. */
export const generateStaticParams = () => [];

export default async function CodeProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <Suspense>
      <CodeWorkspace projectId={decodeURIComponent(projectId)} />
    </Suspense>
  );
}
