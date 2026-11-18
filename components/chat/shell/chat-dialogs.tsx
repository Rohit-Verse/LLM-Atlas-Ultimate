"use client";

import * as React from "react";
import { ConnectorsDialog } from "@/components/chat/connectors-dialog";
import { GithubDialog } from "@/components/chat/github-dialog";
import { MemoryDialog } from "@/components/chat/memory-dialog";
import { PluginsDialog } from "@/components/chat/plugins-dialog";
import { ProjectsDialog } from "@/components/chat/projects-dialog";
import { SettingsDialog } from "@/components/chat/settings-dialog";
import { SkillsDialog } from "@/components/chat/skills-dialog";
import type { Attachment } from "@/lib/chat/types";

/** The chat's settings-style dialogs. At most one is open at a time. */
export type ChatDialog =
  | "settings"
  | "memory"
  | "skills"
  | "connectors"
  | "plugins"
  | "github"
  | "projects";

export function ChatDialogs({
  open,
  onOpenChange,
  onSkillsChanged,
  onConnectorsChanged,
  activeProjectId,
  onAssignProject,
  onUsePrompt,
  onAttach,
}: {
  open: ChatDialog | null;
  onOpenChange: (dialog: ChatDialog | null) => void;
  onSkillsChanged: () => void;
  onConnectorsChanged: () => void;
  activeProjectId: string | null;
  onAssignProject: (projectId: string | null) => void;
  onUsePrompt?: (text: string) => void;
  onAttach?: (attachment: Attachment) => void;
}) {
  const bind = (name: ChatDialog) => ({
    open: open === name,
    onOpenChange: (o: boolean) => onOpenChange(o ? name : null),
  });
  return (
    <>
      <SettingsDialog {...bind("settings")} />
      <MemoryDialog {...bind("memory")} />
      <SkillsDialog {...bind("skills")} onChanged={onSkillsChanged} />
      <ConnectorsDialog
        {...bind("connectors")}
        onChanged={onConnectorsChanged}
        onUsePrompt={onUsePrompt}
        onAttach={onAttach}
      />
      <PluginsDialog
        {...bind("plugins")}
        onChanged={() => {
          onSkillsChanged();
          onConnectorsChanged();
        }}
      />
      <GithubDialog {...bind("github")} />
      <ProjectsDialog
        {...bind("projects")}
        activeProjectId={activeProjectId}
        onAssign={onAssignProject}
      />
    </>
  );
}
