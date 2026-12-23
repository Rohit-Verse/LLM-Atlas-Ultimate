"use client";

import * as React from "react";
import { FileQuestion, FileText, PanelLeft, Save } from "lucide-react";
import { CodeEditor } from "@/components/code/editor";
import { EditorTabs } from "@/components/code/editor-tabs";
import { FileTree } from "@/components/code/file-tree";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { languageOf } from "@/lib/code/language";
import { useWidth } from "@/lib/hooks/use-width";
import { useCodeStore } from "@/lib/store/code-store";
import { cn } from "@/lib/utils";

/** From here the list of files has room beside the open one. */
const SIDE_BY_SIDE = 540;

/** The project's files, and the open one in an editor. */
export function FilesPane() {
  const box = React.useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const paths = useCodeStore((s) => s.paths);
  const extraDirs = useCodeStore((s) => s.extraDirs);
  const changed = useCodeStore((s) => s.changedMap);
  const activePath = useCodeStore((s) => s.activePath);
  const tab = useCodeStore((s) => s.tabs.find((t) => t.path === s.activePath) ?? null);
  const reveal = useCodeStore((s) => s.reveal);
  const booting = useCodeStore((s) => s.status === "booting" || s.status === "idle");
  const store = useCodeStore.getState();

  const wide = width >= SIDE_BY_SIDE;
  const [list, setList] = React.useState<boolean | null>(null);
  // In a thin pane the list and the file take turns.
  const showList = list ?? (wide || !activePath);
  const chose = () => {
    if (!wide) setList(false);
  };
  // A step in the conversation asked for a line: it must be on screen.
  React.useEffect(() => {
    if (reveal && !wide) setList(false);
  }, [reveal, wide]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void useCodeStore.getState().saveTab();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const unsaved = !!tab && tab.value !== tab.saved;

  return (
    <div ref={box} className="flex h-full min-h-0 flex-col bg-code">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <IconButton label={showList ? "Hide file list" : "Show file list"} on={showList} onClick={() => setList(!showList)}>
          <PanelLeft />
        </IconButton>
        {(wide || !showList) && <EditorTabs />}
        {unsaved && (
          <Button variant="ghost" size="sm" className="ml-auto shrink-0" onClick={() => void store.saveTab()} title="Ctrl+S">
            <Save /> Save
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        {showList && (
          <div className={cn("min-h-0 overflow-y-auto", wide ? "w-56 shrink-0 border-r border-border" : "flex-1")}>
            <FileTree
              paths={paths}
              extraDirs={extraDirs}
              activePath={activePath ?? ""}
              changed={changed}
              onSelect={(p) => {
                chose();
                void store.openFile(p);
              }}
              onCreateFile={(p) => {
                chose();
                void store.createFile(p);
              }}
              onCreateFolder={store.createFolder}
              onRename={(a, b) => void store.renamePath(a, b)}
              onDelete={(p) => void store.deletePath(p)}
            />
          </div>
        )}
        {(wide || !showList) && (
          <div className="min-h-0 min-w-0 flex-1">
            {tab?.binary ? (
              <Quiet icon={FileQuestion}>{tab.path} is not a text file, so it cannot be shown here.</Quiet>
            ) : tab ? (
              <CodeEditor
                path={tab.path}
                value={tab.value}
                language={languageOf(tab.path)}
                onChange={(v) => store.setTabValue(tab.path, v)}
                reveal={reveal && reveal.path === tab.path ? reveal : null}
              />
            ) : (
              <Quiet icon={FileText}>{booting ? "Opening the project…" : "Choose a file to read or edit it."}</Quiet>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function Quiet({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm text-muted-foreground">
      <Icon className="size-6 opacity-50" />
      <div className="max-w-xs">{children}</div>
    </div>
  );
}
