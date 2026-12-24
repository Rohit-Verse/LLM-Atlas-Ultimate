import type { Metadata } from "next";
import { Root } from "@/components/page/root";
import { ProjectsClient } from "@/components/projects/projects-client";

export const metadata: Metadata = {
  title: "Projects",
  description: "Instructions, files, chats and coding tasks that belong together, and that Atlas keeps in mind for all of them.",
};

export default function ProjectsPage() {
  return (
    <Root>
      <ProjectsClient />
    </Root>
  );
}
