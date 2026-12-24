"use client";

import * as React from "react";
import { Paperclip } from "lucide-react";
import { Chip, ComposerBox } from "@/components/conversation/composer-box";
import { IconButton } from "@/components/ui/icon-button";
import { Segmented } from "@/components/ui/segmented";
import { useGo } from "@/components/workbench/use-go";
import { parseAttachment } from "@/lib/chat/attachments";
import { useDraft } from "@/lib/hooks/use-draft";
import type { WholeProject } from "@/lib/projects/join";
import { useProjectsStore } from "@/lib/store/projects-store";

/** The message box of a project: a question for Chat, or work for Code. */
export function ProjectAsk({ project }: { project: WholeProject }) {
  const { startNew } = useGo();
  const [side, setSide] = React.useState<"chat" | "code">("chat");
  const [text, setText] = useDraft(`project:${project.id}`);
  const [files, setFiles] = React.useState<File[]>([]);
  const [going, setGoing] = React.useState(false);
  const pick = React.useRef<HTMLInputElement>(null);

  const send = async () => {
    const said = text.trim();
    if (going || (!said && !files.length)) return;
    setGoing(true);
    try {
      const read = await Promise.all(files.map((f) => parseAttachment(f)));
      useProjectsStore.getState().ensure(project.id, project.name);
      setText("");
      setFiles([]);
      startNew(side, said, { files: read.filter((f) => !f.failed), project: project.id, begin: true });
    } finally {
      setGoing(false);
    }
  };

  return (
    <>
      <input
        ref={pick}
        type="file"
        multiple
        className="hidden"
        aria-label="Files for this message"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          setFiles((f) => [...f, ...list]);
        }}
      />
      <ComposerBox
        value={text}
        onChange={setText}
        onSend={() => void send()}
        disabled={going}
        label={`Message in ${project.name}`}
        placeholder={side === "chat" ? "Ask something in this project" : "Describe what to build or change"}
        hasExtras={files.length > 0}
        onFiles={(list) => setFiles((f) => [...f, ...list])}
        chips={
          files.length > 0 &&
          files.map((f, i) => (
            <Chip key={`${f.name}:${i}`} icon={<Paperclip />} onRemove={() => setFiles((all) => all.filter((_, n) => n !== i))} removeLabel={`Remove ${f.name}`}>
              {f.name}
            </Chip>
          ))
        }
        left={
          <>
            <IconButton label="Add files" side="top" className="size-9 rounded-full" onClick={() => pick.current?.click()}>
              <Paperclip />
            </IconButton>
            <Segmented
              label="Who does it"
              value={side}
              onChange={setSide}
              options={[
                { value: "chat", label: "Chat" },
                { value: "code", label: "Code" },
              ]}
            />
          </>
        }
      />
    </>
  );
}
