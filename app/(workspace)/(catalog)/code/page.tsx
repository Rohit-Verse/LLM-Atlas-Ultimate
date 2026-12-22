import type { Metadata } from "next";
import { ProjectsClient } from "@/components/code/projects-client";

export const metadata: Metadata = {
  title: "Atlas Code",
  description:
    "Coding projects in your browser: an agent that reads, edits and runs real code in a WebContainer (Node) and Pyodide (Python) sandbox, verifies its work, and keeps checkpoints you can rewind.",
};

export default function CodeProjectsPage() {
  return <ProjectsClient />;
}
