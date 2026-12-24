"use client";

import * as React from "react";
import { Code2, FileText, Image as ImageIcon, PanelsTopLeft, Presentation, Table2, Workflow, type LucideIcon } from "lucide-react";
import { newestOf, versionFrom, type MadeFile } from "@/components/chat/hooks/use-chat-files";
import { filesIn } from "@/lib/chat/artifact-extract";
import type { ArtifactType } from "@/lib/chat/artifact-sandbox";
import { entryPathOf, fileKind, isShown, isTable } from "@/lib/chat/file-kinds";
import { fileName } from "@/lib/chat/files/save";
import { writtenText } from "@/lib/chat/parts";
import type { ChatMessage } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const KINDS: Record<ArtifactType, { icon: LucideIcon; name: string }> = {
  html: { icon: PanelsTopLeft, name: "Web page" },
  react: { icon: PanelsTopLeft, name: "React component" },
  svg: { icon: ImageIcon, name: "Drawing" },
  mermaid: { icon: Workflow, name: "Diagram" },
  markdown: { icon: FileText, name: "Document" },
  document: { icon: FileText, name: "Document" },
  slides: { icon: Presentation, name: "Slides" },
  code: { icon: Code2, name: "Code" },
};
const TABLE = { icon: Table2, name: "Table" };

// Apart from what can be done with a reply: this changes with every file, and then only these cards are drawn again.
const Context = React.createContext<readonly MadeFile[]>([]);
export const MadeFilesProvider = Context.Provider;

/**
 * What a reply made, as one row that opens it.
 *
 * Its source stays out of the conversation: six hundred lines of markup
 * between two sentences is not something anyone reads, and the pane beside the
 * chat has it, next to the thing itself.
 */
export function MadeCard({ message: m, paths, live, onOpen }: { message: ChatMessage; /** Never empty. */ paths: string[]; live: boolean; onOpen: (path: string) => void }) {
  const files = React.useContext(Context);
  const path = entryPathOf(paths.filter(isShown)) ?? entryPathOf(paths)!;
  const file = files.find((f) => f.path === path);
  const kept = file && versionFrom(file, m.id);
  const text = live || !kept ? filesIn(writtenText(m)) : [];
  /** In its own text, and maybe not finished. */
  const here = kept ? undefined : text.find((f) => f.path === path);
  const { icon: Icon, name } = isTable(path) ? TABLE : KINDS[fileKind(path).kind];
  const writing = live ? text.find((f) => f.complete === false) : undefined;

  // Changed by a tool a moment ago, it is no version of this reply yet, but it has its name.
  const title = kept?.title ?? here?.title ?? (file && newestOf(file).title);
  const more = paths.length - 1;
  const said = writing
    ? `Writing${writing.path === path ? "" : ` ${fileName(writing.path)}`}, ${writing.code.split("\n").length.toLocaleString("en-US")} lines`
    : [name, kept?.number && kept.number > 1 && `version ${kept.number}`, more > 0 && (more === 1 ? "and 1 more file" : `and ${more} more files`)].filter(Boolean).join(", ");
  const errors = m.artifactErrors?.length ?? 0;

  return (
    <button
      type="button"
      onClick={() => onOpen(path)}
      className="group/made my-3 flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-sm transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title && title !== path ? title : fileName(path)}</span>
        <span className="tnum block truncate text-muted-foreground">
          <span className={cn(writing && "atlas-live-text")}>{said}</span>
          {errors > 0 && <span className="text-danger">, {errors === 1 ? "1 error" : `${errors} errors`}</span>}
        </span>
      </span>
      <span className="shrink-0 text-muted-foreground transition-colors group-hover/made:text-foreground">Open</span>
    </button>
  );
}
