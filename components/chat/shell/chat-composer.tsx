"use client";

import * as React from "react";
import { Composer } from "@/components/chat/composer";
import type { ChatDialog } from "@/components/chat/shell/chat-dialogs";
import type { Attachment } from "@/lib/chat/types";
import { isEnabled } from "@/lib/store/flags-store";
import { useIncognitoStore } from "@/lib/store/incognito-store";
import { useSettingsStore } from "@/lib/store/settings-store";

export interface ChatComposerProps {
  input: string;
  setInput: (v: string) => void;
  pending: Attachment[];
  onRemoveAttachment: (id: string) => void;
  parsing: boolean;
  streaming: boolean;
  skillCount: number;
  connectorCount: number;
  projectName: string | null;
  onOpenDialog: (dialog: ChatDialog) => void;
  /** Detection, not the user, chose build mode for the running turn. */
  autoBuild: boolean;
  onDeclineAutoBuild: () => void;
  /** The user chose a mode or moved the agent control: a decision for the whole conversation. */
  onModeDecided: () => void;
  canEscalate: boolean;
  onEscalate: () => void;
  onSummarize?: () => void;
  onFiles: (files: FileList | File[]) => void;
  onSend: () => void;
  onStop: () => void;
  editingLast: boolean;
  onEditLast: () => void;
  onCancelEdit: () => void;
}

/**
 * The composer, bound to the chat's settings.
 *
 * Every switch here is a persisted setting, so they are read and written here
 * rather than threaded through the page as two dozen props.
 */
export function ChatComposer(p: ChatComposerProps) {
  const settings = useSettingsStore();
  const incognito = useIncognitoStore((s) => s.active);
  const toggleIncognito = useIncognitoStore((s) => s.toggle);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const research = isEnabled("deepResearch");

  return (
    <>
      <Composer
        input={p.input}
        setInput={p.setInput}
        pending={p.pending}
        parsing={p.parsing}
        streaming={p.streaming}
        webSearch={settings.webSearch}
        memory={settings.memory}
        incognito={incognito}
        skills={settings.skills}
        skillCount={p.skillCount}
        onToggleSkills={() => settings.toggle("skills")}
        onOpenSkills={() => p.onOpenDialog("skills")}
        connectorCount={p.connectorCount}
        onOpenConnectors={() => p.onOpenDialog("connectors")}
        reasoningEffort={settings.reasoningEffort}
        onReasoningChange={(r) => settings.set({ reasoningEffort: r })}
        // Off whenever the flag is off, so the switch never claims a state the
        // turn will not honour.
        research={settings.research && research}
        onToggleResearch={research ? () => settings.toggle("research") : undefined}
        researchAvailable={research}
        github={settings.github}
        onToggleGithub={() => settings.toggle("github")}
        onOpenGithub={() => p.onOpenDialog("github")}
        codeExecution={settings.codeExecution}
        onToggleCodeExecution={() => settings.toggle("codeExecution")}
        atlasTools={settings.atlasTools}
        onToggleAtlasTools={() => settings.toggle("atlasTools")}
        planMode={settings.planMode}
        onTogglePlanMode={() => settings.toggle("planMode")}
        agenticMode={settings.agenticMode}
        onAgenticModeChange={(mode) => {
          settings.set({ agenticMode: mode, seenAutoBuild: true });
          p.onModeDecided();
        }}
        onModeChange={(mode) => {
          settings.set({
            agenticMode: mode === "build" ? "always" : mode === "auto" ? "auto" : "off",
            research: mode === "research",
            seenAutoBuild: true,
          });
          p.onModeDecided();
        }}
        autoBuild={p.autoBuild}
        onDeclineAutoBuild={p.onDeclineAutoBuild}
        onToggleWeb={() => settings.toggle("webSearch")}
        onToggleMemory={() => settings.toggle("memory")}
        onToggleIncognito={toggleIncognito}
        onOpenProjects={() => p.onOpenDialog("projects")}
        hasProject={!!p.projectName}
        projectName={p.projectName}
        canEscalate={p.canEscalate}
        onEscalate={p.onEscalate}
        onSummarize={p.onSummarize}
        onRemoveAttachment={p.onRemoveAttachment}
        onPickFiles={() => fileRef.current?.click()}
        onFiles={p.onFiles}
        onSend={p.onSend}
        onStop={p.onStop}
        editingLast={p.editingLast}
        onEditLast={p.onEditLast}
        onCancelEdit={p.onCancelEdit}
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) p.onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
}
