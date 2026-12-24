import type { Metadata } from "next";
import { CodeProjects } from "@/components/code/projects";

export const metadata: Metadata = { title: "Projects | Atlas Code" };

export default function CodeProjectsPage() {
  return <CodeProjects />;
}
