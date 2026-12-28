import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { ProjectPage } from "@/components/projects/project-page";

/** Its name is only in the browser. */
export const metadata: Metadata = { title: "Project" };

/** Built when somebody first asks for one, and kept. */
export const generateStaticParams = () => [];

export default async function OneProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Root>
      <ProjectPage id={decodeURIComponent(id)} />
    </Root>
  );
}
