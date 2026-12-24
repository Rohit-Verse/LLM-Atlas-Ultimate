"use client";

import * as React from "react";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { joinProjects, type WholeProject } from "./join";

/** Every project of this browser. `ready` once those with only code are among them. */
export function useProjects(): { projects: WholeProject[]; ready: boolean; error: string | null } {
  const records = useProjectsStore((s) => s.projects);
  const code = useCodeIndex((s) => s.projects);
  const error = useCodeIndex((s) => s.error);
  const load = useCodeIndex((s) => s.load);
  React.useEffect(() => void load(), [load]);
  const projects = React.useMemo(() => joinProjects(records, code ?? []), [records, code]);
  return { projects, ready: code !== null, error };
}
