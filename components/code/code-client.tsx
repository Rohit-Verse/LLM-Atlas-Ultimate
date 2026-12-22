"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Brain,
  FileDiff,
  X,
  Save,
  Loader2,
  Globe,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  FileQuestion,
} from "lucide-react";
import { CodeEditor } from "@/components/code/editor";
import { EditorTabs } from "@/components/code/editor-tabs";
import { FileTree } from "@/components/code/file-tree";
import { BottomPanel } from "@/components/code/bottom-panel";
import { AgentPanel } from "@/components/code/agent/agent-panel";
import { ChangesView } from "@/components/code/changes-view";
import { PreviewPane } from "@/components/code/preview-pane";
import { Button } from "@/components/ui/button";
import { ResizeHandle } from "@/components/ui/resizable";
import { useCodeStore } from "@/lib/store/code-store";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useMediaQueryLayout } from "@/lib/hooks/use-media-query";
import { useResizableSurface, type PanelSpec } from "@/lib/hooks/use-panel-resize";
import { CODE_AGENT, CODE_CENTER_MIN, CODE_EDITOR_MIN, CODE_EXPLORER, CODE_TERMINAL } from "@/lib/panels";
import { popEscalation } from "@/lib/chat/escalate";
import { ProjectBar } from "@/components/code/project-bar";
import { Toaster } from "@/components/ui/toast";
import { AppLink } from "@/components/nav/app-link";
import { ConnectForm, RunnerInstructions } from "@/components/code/connect-folder";

const LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", mjs: "javascript",
  cjs: "javascript", jsx: "javascript", json: "json", md: "markdown",
  py: "python", css: "css", html: "html", htm: "html", yml: "yaml",
  yaml: "yaml", svg: "xml", xml: "xml", sh: "shell", txt: "plaintext",
  go: "go", rs: "rust", java: "java", kt: "kotlin", rb: "ruby", php: "php",
  c: "c", h: "c", cpp: "cpp", cs: "csharp", swift: "swift", sql: "sql", toml: "ini",
};

function langFor(path: string | null): string {
  if (!path) return "plaintext";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return LANG[ext] ?? "plaintext";
}

/**
 * COOP/COEP only apply on a full document load, so arriving at /code via
 * client-side navigation leaves the page without cross-origin isolation and
 * WebContainer can't start. One hard reload (guarded so it can't loop) picks
 * the headers up.
 */
function useCrossOriginIsolationReload(): boolean {
  const [decided, setDecided] = React.useState(false);
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const KEY = "atlas-coi-reload";
    if (crossOriginIsolated) {
      sessionStorage.removeItem(KEY);
      setDecided(true);
      return;
    }
    if (!sessionStorage.getItem(KEY)) {
      sessionStorage.setItem(KEY, "1");
      window.location.reload();
      return; // reloading: leave decided=false so we don't boot twice
    }
    // Reloaded once and still not isolated (unsupported browser/env):
    // proceed; the workspace falls back to the in-memory FS.
    setDecided(true);
  }, []);
  return decided;
}

type View = "editor" | "changes" | "preview";

export function CodeClient({ projectId }: { projectId: string }) {
  const keyHeaders = useUserKeyHeaders();

  // Field by field: the store also holds the agent trace, which changes every
  // 48ms during a run, and none of this tree should re-render for it.
  const status = useCodeStore((s) => s.status);
  const bootNote = useCodeStore((s) => s.bootNote);
  const paths = useCodeStore((s) => s.paths);
  const extraDirs = useCodeStore((s) => s.extraDirs);
  const changedMap = useCodeStore((s) => s.changedMap);
  const activePath = useCodeStore((s) => s.activePath);
  const activeTab = useCodeStore((s) => s.tabs.find((t) => t.path === s.activePath) ?? null);
  const reveal = useCodeStore((s) => s.reveal);
  const running = useCodeStore((s) => s.running);
  const previewUrl = useCodeStore((s) => s.previewUrl);
  const serverCount = useCodeStore((s) => s.servers.length);
  const boot = useCodeStore((s) => s.boot);

  const [view, setView] = React.useState<View>("editor");
  const [agentOpen, setAgentOpen] = React.useState(false);
  const isolationDecided = useCrossOriginIsolationReload();

  // ── Resizable frames ────────────────────────────────────────────────────────
  const rootRef = React.useRef<HTMLDivElement>(null);
  const centerRef = React.useRef<HTMLDivElement>(null);
  const explorerToggleRef = React.useRef<HTMLButtonElement>(null);
  const agentToggleRef = React.useRef<HTMLButtonElement>(null);

  // Layout-effect media queries: these decide sizes, and the post-paint
  // variant would show one frame with a hidden panel still holding its share.
  const explorerVisible = useMediaQueryLayout("(min-width: 768px)");
  const agentVisible = useMediaQueryLayout("(min-width: 1280px)");

  const specs = React.useMemo<PanelSpec[]>(
    () => [
      {
        key: "codeExplorer",
        cssVar: "--atlas-code-explorer",
        constraints: CODE_EXPLORER,
        axis: "x",
        anchoredRight: false,
        centerMin: CODE_CENTER_MIN,
        label: "File explorer",
        active: explorerVisible,
        toggleRef: explorerToggleRef,
      },
      {
        key: "codeAgent",
        cssVar: "--atlas-code-agent",
        constraints: CODE_AGENT,
        axis: "x",
        anchoredRight: true,
        centerMin: CODE_CENTER_MIN,
        label: "Agent panel",
        active: agentVisible,
        toggleRef: agentToggleRef,
      },
      {
        key: "codeTerminal",
        cssVar: "--atlas-code-terminal",
        constraints: CODE_TERMINAL,
        axis: "y",
        anchoredRight: true,
        centerMin: CODE_EDITOR_MIN,
        label: "Terminal",
        // The center column, never the viewport: on mobile the root carries
        // `pb-16` for the tab bar, so the two differ by 64px.
        containerRef: centerRef,
      },
    ],
    [explorerVisible, agentVisible],
  );

  const panels = useResizableSurface(rootRef, specs);
  const explorer = panels.codeExplorer;
  const agent = panels.codeAgent;
  const terminal = panels.codeTerminal;

  const ingestEscalation = useCodeStore((s) => s.ingestEscalation);
  const escalationHandled = React.useRef(false);

  React.useEffect(() => {
    if (isolationDecided) void boot(projectId);
  }, [isolationDecided, boot, projectId]);

  // Writes are batched on a short timer; push them out before the tab goes.
  React.useEffect(() => {
    const flush = () => void useCodeStore.getState().flushFiles();
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  React.useEffect(() => {
    if (status !== "ready" && status !== "fallback") return;
    if (escalationHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("escalation")) return;
    escalationHandled.current = true;
    const payload = popEscalation();
    if (payload) {
      setAgentOpen(true);
      void ingestEscalation(payload, keyHeaders);
    }
    window.history.replaceState({}, "", window.location.pathname);
  }, [status, ingestEscalation, keyHeaders]);

  // A dev server coming up opens the preview; a jump to a line opens the editor.
  const prevPreview = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (previewUrl && !prevPreview.current) setView("preview");
    if (!previewUrl && view === "preview") setView("editor");
    prevPreview.current = previewUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewUrl]);
  React.useEffect(() => {
    if (reveal) setView("editor");
  }, [reveal]);

  // Ctrl/Cmd+S saves the active tab.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void useCodeStore.getState().saveTab();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Panel toggles, in the capture phase: Monaco owns several of these chords
  // on its hidden textarea.
  const togglesRef = React.useRef({ explorer, terminal, agent });
  togglesRef.current = { explorer, terminal, agent };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const t = togglesRef.current;
      const key = e.key.toLowerCase();
      const target = key === "b" ? t.explorer : key === "j" ? t.terminal : key === "i" ? t.agent : null;
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      target.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const dirty = !!activeTab && activeTab.value !== activeTab.saved;
  const changeCount = Object.keys(changedMap).length;
  const store = useCodeStore.getState();

  const agentPanel = <AgentPanel keyHeaders={keyHeaders} onReview={() => setView("changes")} />;

  return (
    <div ref={rootRef} className="-mb-24 flex h-[calc(100dvh-4rem)] overflow-hidden pb-16 lg:mb-0 lg:pb-0">
      <Toaster />
      {/* File tree. Width in a CSS var so a drag does not re-render this tree,
          Monaco and the agent timeline. */}
      <aside
        id={explorer.id}
        data-collapsed={explorer.collapsed}
        className="atlas-panel hidden w-[var(--atlas-code-explorer,13rem)] shrink-0 flex-col overflow-hidden bg-surface/40 md:flex"
      >
        <ProjectBar />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {status === "booting" || status === "idle" ? (
            <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> starting…
            </div>
          ) : status === "disconnected" ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">Not connected to this folder&rsquo;s runner.</p>
          ) : status === "missing" ? (
            <div className="space-y-2 px-3 py-4 text-xs text-muted-foreground">
              <p>This project is not in this browser. Projects are stored locally, per browser.</p>
              <AppLink href="/code" className="text-action underline-offset-2 hover:underline">
                All projects
              </AppLink>
            </div>
          ) : (
            <FileTree
              paths={paths}
              extraDirs={extraDirs}
              activePath={activePath ?? ""}
              changed={changedMap}
              onSelect={(p) => {
                setView("editor");
                void store.openFile(p);
              }}
              onCreateFile={(p) => {
                setView("editor");
                void store.createFile(p);
              }}
              onCreateFolder={(p) => store.createFolder(p)}
              onRename={(a, b) => void store.renamePath(a, b)}
              onDelete={(p) => void store.deletePath(p)}
            />
          )}
        </div>
        {status === "fallback" && (
          <div className="border-t border-border p-2 text-2xs text-amber" title={bootNote}>
            Limited mode: no shell in this browser. Files are still saved, and Python works.
          </div>
        )}
      </aside>
      <ResizeHandle {...explorer.handleProps} orientation="vertical" className="hidden md:block" />

      {/* Editor + bottom panel */}
      <div ref={centerRef} className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 items-end gap-1 border-b border-border bg-surface/30 pl-2 pr-2">
          <Button
            ref={explorerToggleRef}
            variant="ghost"
            size="icon-sm"
            className="mb-1 hidden shrink-0 md:inline-flex"
            aria-expanded={!explorer.collapsed}
            aria-controls={explorer.id}
            title={explorer.collapsed ? "Show explorer (Ctrl+B)" : "Hide explorer (Ctrl+B)"}
            onClick={explorer.toggle}
          >
            {explorer.collapsed ? <PanelLeft className="size-4" /> : <PanelLeftClose className="size-4" />}
          </Button>
          <EditorTabs onActivate={() => setView("editor")} />
          <div className="mb-1 ml-auto flex shrink-0 items-center gap-1">
            {dirty && view === "editor" && (
              <Button variant="ghost" size="sm" onClick={() => void store.saveTab()} title="Save (Ctrl+S)">
                <Save className="size-4" /> Save
              </Button>
            )}
            {serverCount > 0 && (
              <Button
                variant={view === "preview" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setView(view === "preview" ? "editor" : "preview")}
                title="Dev server preview"
              >
                <Globe className="size-4" />
                Preview
              </Button>
            )}
            <Button variant={view === "changes" ? "secondary" : "ghost"} size="sm" onClick={() => setView(view === "changes" ? "editor" : "changes")}>
              <FileDiff className="size-4" />
              Changes
              {changeCount > 0 && <span className="rounded-full bg-surface-3 px-1.5 text-2xs tabular-nums">{changeCount}</span>}
            </Button>
            <Button
              ref={agentToggleRef}
              variant="ghost"
              size="icon-sm"
              className="hidden shrink-0 xl:inline-flex"
              aria-expanded={!agent.collapsed}
              aria-controls={agent.id}
              title={agent.collapsed ? "Show agent (Ctrl+I)" : "Hide agent (Ctrl+I)"}
              onClick={agent.toggle}
            >
              {agent.collapsed ? <PanelRight className="size-4" /> : <PanelRightClose className="size-4" />}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          {status === "disconnected" ? (
            <div className="h-full overflow-y-auto bg-code">
              <div className="mx-auto max-w-lg space-y-4 px-6 py-10">
                <h2 className="text-base font-semibold">Connect to {store.project?.local?.root ?? "the folder"}</h2>
                <p className="text-sm text-muted-foreground">{bootNote}</p>
                <RunnerInstructions />
                <ConnectForm onConnected={() => void store.boot(projectId)} />
              </div>
            </div>
          ) : view === "preview" ? (
            <PreviewPane
              onClose={() => {
                store.dismissPreview();
                setView("editor");
              }}
            />
          ) : view === "changes" ? (
            <ChangesView />
          ) : activeTab?.binary ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-code text-xs text-muted-foreground">
              <FileQuestion className="size-6 opacity-50" />
              {activeTab.path} is a binary file.
            </div>
          ) : activeTab ? (
            <CodeEditor
              path={activeTab.path}
              value={activeTab.value}
              language={langFor(activeTab.path)}
              onChange={(v) => store.setTabValue(activeTab.path, v)}
              reveal={reveal && reveal.path === activeTab.path ? reveal : null}
            />
          ) : (
            <div className="flex h-full items-center justify-center bg-code text-xs text-muted-foreground">
              {status === "booting" ? "Starting the workspace…" : "Open a file from the explorer"}
            </div>
          )}
        </div>

        {/* Occupies layout rather than overlaying, so it never lands on
            Monaco's scrollbar and steals the drag. */}
        <ResizeHandle {...terminal.handleProps} orientation="horizontal" inline />
        {/* Collapses to its h-8 header, so clicking the header is always a way back. */}
        <div id={terminal.id} className="atlas-panel h-[var(--atlas-code-terminal,13rem)] shrink-0 overflow-hidden">
          <BottomPanel collapsed={terminal.collapsed} onToggleCollapsed={terminal.toggle} />
        </div>
      </div>

      <ResizeHandle {...agent.handleProps} orientation="vertical" className="hidden xl:block" />
      <aside
        id={agent.id}
        data-collapsed={agent.collapsed}
        className="atlas-panel hidden w-[var(--atlas-code-agent,400px)] shrink-0 overflow-hidden xl:flex"
      >
        {/* `hidden xl:flex` still mounts, so below xl this renders nothing,
            or the sheet below would be a duplicate. */}
        {agentVisible && agentPanel}
      </aside>

      <button
        onClick={() => setAgentOpen(true)}
        className="fixed bottom-24 right-4 z-30 inline-flex items-center gap-2 rounded-2xl bg-action px-4 py-3 text-sm font-medium text-action-foreground shadow-glow xl:hidden"
      >
        <Brain className="size-4" /> Agent
        {running && <span className="size-1.5 animate-pulse-dot rounded-full bg-white" />}
      </button>

      <AnimatePresence>
        {agentOpen && !agentVisible && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 xl:hidden">
            <div className="absolute inset-0 bg-background/60 backdrop-blur-sm" onClick={() => setAgentOpen(false)} />
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 34 }}
              className="absolute inset-y-0 right-0 w-[90%] max-w-md border-l border-border bg-surface md:max-w-lg"
            >
              <button
                onClick={() => setAgentOpen(false)}
                aria-label="Close agent"
                className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-lg border border-border bg-surface-2 text-muted-foreground"
              >
                <X className="size-4" />
              </button>
              {agentPanel}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
