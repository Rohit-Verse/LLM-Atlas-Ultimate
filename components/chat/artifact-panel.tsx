"use client";

import * as React from "react";
import {
  X,
  Code2,
  Pencil,
  Eye,
  Copy,
  Check,
  Download,
  ExternalLink,
  GitCompareArrows,
  ChevronLeft,
  ChevronRight,
  Wand2,
  Undo2,
  AlertTriangle,
  Maximize2,
  Minimize2,
  FileWarning,
  Printer,
  FolderDown,
  CopyPlus,
} from "lucide-react";
import { Markdown } from "@/components/markdown";
import { MermaidBlock } from "@/components/mermaid";
import { DiffViewer } from "@/components/diff-viewer";
import { ArtifactCodeEditor } from "@/components/chat/artifact-code-editor";
import { DocumentView, SlidesView } from "@/components/chat/document-view";
import { cn } from "@/lib/utils";
import { createPortal } from "react-dom";
import { AtlasBrowser } from "@/components/browser/atlas-browser";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { fileSlug } from "@/lib/chat/document";
import {
  hasTabPayload,
  loadTabPayload,
  samePayload,
  saveTabPayload,
  tabIdFor,
  tabUrl,
  type ArtifactTabPayload,
} from "@/lib/chat/artifact-tab";
import { printClientScript, printRenderedNode, requestFramePrint } from "@/lib/chat/print";
import {
  ARTIFACT_SANDBOX,
  docFor,
  isExecutable,
  isProse,
  printModeFor,
  type Artifact,
  type ArtifactType,
} from "@/lib/chat/artifact-sandbox";

// The sandbox/CSP rules and the fence scanner both live in lib/ so they can be
// unit tested; re-exported here so existing importers of this module keep
// working.
export {
  ARTIFACT_SANDBOX,
  docFor,
  isExecutable,
  type Artifact,
  type ArtifactType,
};
export { extractArtifact, stripArtifactBlock } from "@/lib/chat/artifact-extract";

const EXT: Record<ArtifactType, string> = {
  html: "html",
  svg: "svg",
  markdown: "md",
  code: "txt",
  mermaid: "mmd",
  react: "jsx",
  document: "md",
  slides: "md",
};

/**
 * One file of a build, with its own version history.
 *
 * The panel used to take a flat `versions: Artifact[]` — a single evolving
 * document. A build has several files, and each has its own history, so the
 * shape gains one dimension: pick a file, then scrub its versions.
 */
export interface ArtifactFile {
  path: string;
  versions: Artifact[];
}

export function ArtifactPanel({
  files,
  selectedPath,
  onSelectPath,
  onClose,
  onEdit,
  artifactId,
  onRevert,
  onFix,
  onErrors,
  onRemix,
  onSaveCode,
  onAskAboutSelection,
  embedded = false,
}: {
  /** Every file in the build. One entry is the ordinary single-artifact case. */
  files: ArtifactFile[];
  selectedPath?: string | null;
  onSelectPath?: (path: string) => void;
  onClose: () => void;
  onEdit?: (instruction: string) => void;
  /** Namespace for `window.storage`. Omitted ⇒ the shim is not injected. */
  artifactId?: string | null;
  /** Make an earlier version current. Receives a 1-based version number. */
  onRevert?: (versionNumber: number) => void;
  /** Ask the model to fix the errors the running artifact reported. */
  onFix?: (errors: string[]) => void;
  /**
   * Copy the whole build into a fresh conversation and switch to it.
   *
   * Takes no argument: a remix is of the build, not of the file on screen.
   * Splitting one file out of a build would leave its imports dangling, and the
   * thing the user is looking at is the build.
   */
  onRemix?: () => void;
  /** Save a hand edit of this file as a new version. */
  onSaveCode?: (path: string, code: string) => void | Promise<void>;
  /** Send the model a change request about a selected snippet. */
  onAskAboutSelection?: (prompt: string) => void;
  /** Report the current error set, so the transcript's card can show a count. */
  onErrors?: (errors: string[]) => void;
  /**
   * Rendered inside the shared rail rather than as its own panel.
   *
   * Drops the left border and the Close button, both of which the rail already
   * provides — two close buttons in one header, one of which closes the whole
   * rail and one of which closes a tab inside it, is a coin toss.
   */
  embedded?: boolean;
}) {
  const active =
    files.find((f) => f.path === selectedPath) ?? files[files.length - 1] ?? { path: "", versions: [] };
  const versions = active.versions;
  const [idx, setIdx] = React.useState(versions.length - 1);
  const [tab, setTab] = React.useState<"preview" | "code" | "diff">("preview");
  const [copied, setCopied] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  /** The preview is expanded over the whole window. */
  const [expanded, setExpanded] = React.useState(false);
  const [runtimeErrors, setRuntimeErrors] = React.useState<string[]>([]);
  const [build, setBuild] = React.useState<{ errors: string[]; warnings: string[] }>({
    errors: [],
    warnings: [],
  });
  /** The Code tab is showing the editor rather than the highlighted source. */
  const [editingCode, setEditingCode] = React.useState(false);
  // Another file, or a new version arriving, closes the editor: its draft was
  // of something that is no longer what is on screen.
  React.useEffect(() => setEditingCode(false), [active.path, versions.length]);

  // The CSP and the runtime <script> tags need an absolute origin, because the
  // frame is opaque-origin and cannot resolve `'self'` or a root-relative path
  // back to Atlas. Resolved after mount so SSR and hydration agree on the empty
  // string, and the iframe is held back until it is known.
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  // Follow the latest version as new ones stream in. Keyed on the path too, so
  // switching files lands on that file's newest version rather than carrying
  // the previous file's scrub position across.
  const lastKey = React.useRef(`${active.path}:${versions.length}`);
  React.useEffect(() => {
    const key = `${active.path}:${versions.length}`;
    if (key !== lastKey.current) {
      setIdx(versions.length - 1);
      lastKey.current = key;
    }
  }, [active.path, versions.length]);

  // A fallback rather than an early return: hooks follow, so bailing out here
  // would change the hook order between renders. The panel is only mounted when
  // there is something to show, so this is a guard, not a state to design for.
  const artifact: Artifact = versions[Math.min(Math.max(idx, 0), versions.length - 1)] ?? {
    type: "code",
    lang: "text",
    code: "",
    title: active.path || "Artifact",
  };
  // Two different senses of "preview", kept apart since prose artifacts arrived:
  // `canRun` is "needs a sandboxed frame", `canPreview` is "has something better
  // to show than its own source".
  const canRun = isExecutable(artifact.type);
  const canPreview = canRun || isProse(artifact.type) || artifact.type === "mermaid";
  const prev = idx > 0 ? versions[idx - 1] : null;
  const streaming = artifact.complete === false;

  const headScript =
    (artifactId ? storageClientScript() : "") + errorClientScript() + printClientScript();

  /**
   * The build as the Atlas browser renders it.
   *
   * Every file at its latest version, except the file on screen, which is at
   * the version being scrubbed, so stepping back through v1..vN previews each
   * version in the context of the rest of the project. Building, the streaming
   * throttle and the inlined runtime all live in `useArtifactDoc`, shared with
   * the full-screen view and the stand-alone tab.
   */
  const entryPath = active.path || defaultEntryFor(artifact.type);
  const filesKey = files.map((f) => `${f.path}:${f.versions.length}`).join(",");
  const project = React.useMemo<ArtifactProject | null>(() => {
    if (!canRun) return null;
    const codes = new Map<string, string>();
    const types = new Map<string, ArtifactType>();
    for (const f of files) {
      const latest = f.versions[f.versions.length - 1];
      if (!latest) continue;
      codes.set(f.path || entryPath, latest.code);
      types.set(f.path || entryPath, latest.type);
    }
    codes.set(entryPath, artifact.code);
    types.set(entryPath, artifact.type);
    return {
      files: codes,
      types,
      lang: artifact.lang,
      title: artifact.title,
      streaming,
      artifactId: artifactId ?? null,
    };
    // `files` identity churns while streaming; its shape is in `filesKey` and
    // the shown file's code in `artifact.code`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRun, filesKey, entryPath, artifact.code, artifact.type, artifact.lang, artifact.title, streaming, artifactId]);
  const start = React.useMemo(() => ({ kind: "project" as const, path: entryPath, hash: "" }), [entryPath]);

  const frameRef = React.useRef<HTMLIFrameElement | null>(null);

  // Another page or version is a different document: its errors start empty.
  React.useEffect(() => {
    setRuntimeErrors([]);
  }, [entryPath, artifact.code]);

  // A bundle that failed to build is shown through the same channel as a runtime
  // error, so "Fix these" works on "cannot resolve import './Nav'" exactly as it
  // does on a thrown exception. Both are things the model wrote and can correct.
  const allErrors = React.useMemo(
    () => [...build.errors, ...runtimeErrors],
    [build.errors, runtimeErrors],
  );

  /**
   * Things the page rendered in spite of.
   *
   * Kept out of `allErrors` on purpose. A missing sibling file used to blank the
   * preview and shout "2 errors" in red over an empty frame, which said the
   * build was broken when it was merely unfinished — and it is unfinished for
   * most of every multi-file build, since a model writes the page before the
   * files the page links to. The page now renders and this says what is still
   * missing, in the state hue rather than the failure one.
   */
  const notices = build.warnings;

  // Reported upward in an effect, not from inside the listener: calling a parent
  // setter during another component's render phase is what React warns about.
  //
  // Notices go up with the errors: the activity row's job is to say what is
  // wrong with the turn's output, and "the page has no stylesheet" belongs
  // there even though the frame did not throw.
  const reportErrors = React.useRef(onErrors);
  reportErrors.current = onErrors;
  React.useEffect(() => {
    reportErrors.current?.([...allErrors, ...notices]);
  }, [allErrors, notices]);

  React.useEffect(() => {
    setTab((t) => (t === "diff" && !prev ? "code" : t));
    if (!canPreview && tab === "preview") setTab("code");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, artifact.type]);

  function download() {
    const blob = new Blob([artifact.code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileSlug(artifact.title, "atlas-artifact")}.${EXT[artifact.type]}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /**
   * The whole build as an archive.
   *
   * One file at a time was right when a conversation could hold one artifact.
   * For a page plus its stylesheet plus its script it means three downloads and
   * the user rebuilding the directory layout by hand — so a multi-file build
   * gets a zip that already has the layout.
   */
  function downloadAll() {
    void import("@/lib/chat/zip").then(({ downloadZip }) => {
      downloadZip(
        files
          .map((f) => ({
            path: f.path,
            content: f.versions[f.versions.length - 1]?.code ?? "",
          }))
          .filter((e) => e.content),
        fileSlug(files[0]?.path ?? "atlas-project", "atlas-project"),
      );
    });
  }

  // PDF export, without a PDF library: the browser's own print pipeline writes
  // it. See lib/chat/print.ts for why that is the design and not a shortcut.
  const proseRef = React.useRef<HTMLDivElement>(null);
  const printMode = printModeFor(artifact.type);
  const canPrint = printMode === "frame" ? tab === "preview" && !expanded : printMode !== null;

  function print() {
    if (printMode === "frame") {
      if (frameRef.current) requestFramePrint(frameRef.current);
      return;
    }
    const host = proseRef.current;
    if (!host) return;
    const root = host.querySelector<HTMLElement>("[data-print-root]") ?? host;
    printRenderedNode(root, artifact.title, artifact.type === "slides" ? "slides" : "document");
  }

  /**
   * The project in its own browser tab.
   *
   * Never a `blob:` URL: that inherits Atlas's origin and would run the model's
   * code unsandboxed. The tab is a first-party page that re-hosts the project in
   * the same locked-down frame. The hand-off goes through localStorage (see
   * `lib/chat/artifact-tab.ts` for why sessionStorage could never work), and the
   * tab follows later versions through `storage` events.
   */
  const tabId = tabIdFor(artifactId ?? fileSlug(files[0]?.path || artifact.title, "artifact"));
  const lastCode = files[files.length - 1]?.versions.at(-1)?.code;
  const tabPayload = React.useMemo<ArtifactTabPayload | null>(() => {
    if (!canRun) return null;
    const out: [string, string][] = [];
    const types: [string, ArtifactType][] = [];
    for (const f of files) {
      const latest = f.versions[f.versions.length - 1];
      if (!latest) continue;
      out.push([f.path || entryPath, latest.code]);
      types.push([f.path || entryPath, latest.type]);
    }
    return {
      v: 1,
      id: tabId,
      title: artifact.title,
      entry: entryPath,
      files: out,
      types,
      lang: artifact.lang,
      artifactId: artifactId ?? null,
      updatedAt: Date.now(),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRun, tabId, filesKey, entryPath, artifact.title, artifact.lang, artifactId, lastCode]);

  const [tabFailed, setTabFailed] = React.useState(false);
  function openTab() {
    if (!tabPayload) return;
    let stored = false;
    try {
      stored = saveTabPayload({ ...tabPayload, updatedAt: Date.now() }, localStorage);
    } catch {
      stored = false;
    }
    // Fail closed: an empty tab is the bug this replaces, and an unsandboxed
    // one would be worse.
    if (!stored) {
      setTabFailed(true);
      setTimeout(() => setTabFailed(false), 4000);
      return;
    }
    // Named, so a second click focuses the same tab rather than stacking copies.
    // `opener` is cut by hand, not with `noopener`, which would also make the
    // name useless for reuse.
    const w = window.open(tabUrl(tabId), `atlas-artifact-${tabId}`);
    if (w) w.opener = null;
  }

  // A tab already open for this project follows the chat: each finished
  // version is written through, and the tab picks it up from the storage event.
  React.useEffect(() => {
    if (!tabPayload || streaming) return;
    try {
      if (!hasTabPayload(tabId, localStorage)) return;
      if (samePayload(loadTabPayload(tabId, localStorage), tabPayload)) return;
      saveTabPayload(tabPayload, localStorage);
    } catch {
      /* storage blocked: the open tab keeps the version it has */
    }
  }, [tabPayload, tabId, streaming]);

  // Esc leaves the expanded view. Not while the page is presenting full
  // screen: the browser spends that Esc on leaving full screen.
  React.useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      // Esc in the address bar resets what was typed; it is not a close.
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
      setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);
  // Leaving the preview (another tab, a file that does not run) collapses it.
  React.useEffect(() => {
    if (tab !== "preview" || !canRun) setExpanded(false);
  }, [tab, canRun]);

  const browser = project && (
    <AtlasBrowser
      project={project}
      start={start}
      origin={origin}
      head={headScript}
      frameRef={frameRef}
      onBuild={setBuild}
      onRuntimeErrors={setRuntimeErrors}
      onOpenTab={openTab}
      expanded={expanded}
      onToggleExpanded={() => setExpanded((v) => !v)}
      hostActions
    />
  );

  return (
    <div
      className={cn(
        "flex h-full flex-col bg-surface",
        !embedded && "border-l border-border",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border px-3",
          embedded ? "h-11" : "h-14",
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-action/10">
            <Code2 className="size-3.5 text-action" />
          </span>
          <span className="truncate">{artifact.title}</span>
          {streaming && (
            <span className="shrink-0 text-2xs font-normal text-muted-foreground">writing…</span>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {canRun && (
            <IconBtn
              title={tabFailed ? "Could not open: browser storage is full or blocked" : "Open in a new tab"}
              onClick={openTab}
            >
              <ExternalLink className={cn("size-4", tabFailed && "text-danger")} />
            </IconBtn>
          )}
          {canRun && tab === "preview" && (
            <IconBtn title="Full screen" onClick={() => setExpanded(true)}>
              <Maximize2 className="size-4" />
            </IconBtn>
          )}
          {canPrint && (
            <IconBtn title="Print / Save as PDF" onClick={print}>
              <Printer className="size-4" />
            </IconBtn>
          )}
          <IconBtn
            title={files.length > 1 ? `Download this file (${active.path})` : "Download source"}
            onClick={download}
          >
            <Download className="size-4" />
          </IconBtn>
          {files.length > 1 && (
            <IconBtn title={`Download all ${files.length} files as a zip`} onClick={downloadAll}>
              <FolderDown className="size-4" />
            </IconBtn>
          )}
          {onRemix && (
            <IconBtn
              title={
                files.length > 1
                  ? `Remix all ${files.length} files into a new chat`
                  : "Remix into a new chat"
              }
              onClick={onRemix}
            >
              <CopyPlus className="size-4" />
            </IconBtn>
          )}
          <IconBtn
            title="Copy"
            onClick={() => {
              navigator.clipboard.writeText(artifact.code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
          </IconBtn>
          {/* The rail owns closing when embedded. Two close buttons in one
              header — one for the tab, one for the panel — is a coin toss. */}
          {!embedded && (
            <IconBtn title="Close" onClick={onClose}>
              <X className="size-4" />
            </IconBtn>
          )}
        </div>
      </div>

      {/* File switcher. Only when there is more than one — a single-file
          artifact should look exactly as it did before multi-file existed. */}
      {files.length > 1 && (
        <div className="flex gap-1 overflow-x-auto border-b border-border px-3 py-1.5">
          {files.map((f) => (
            <button
              key={f.path}
              onClick={() => onSelectPath?.(f.path)}
              className={cn(
                "shrink-0 rounded-lg px-2 py-1 font-mono text-2xs transition-colors",
                f.path === active.path
                  ? "bg-surface-2 text-action"
                  : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
              )}
            >
              {f.path}
            </button>
          ))}
        </div>
      )}

      {/* Tabs + version nav */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div className="inline-flex rounded-lg border border-border bg-surface-2/60 p-0.5 text-xs">
          {canPreview && (
            <TabBtn active={tab === "preview"} onClick={() => setTab("preview")}>
              <Eye className="size-3.5" /> Preview
            </TabBtn>
          )}
          <TabBtn active={tab === "code"} onClick={() => setTab("code")}>
            <Code2 className="size-3.5" /> Code
          </TabBtn>
          {prev && (
            <TabBtn active={tab === "diff"} onClick={() => setTab("diff")}>
              <GitCompareArrows className="size-3.5" /> Diff
            </TabBtn>
          )}
        </div>
        {versions.length > 1 && (
          <div className="flex items-center gap-1 text-2xs text-muted-foreground">
            <button
              disabled={idx === 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              className="grid size-6 place-items-center rounded hover:bg-surface-2 disabled:opacity-40"
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <span className="tabular-nums">
              v{idx + 1}/{versions.length}
            </span>
            <button
              disabled={idx === versions.length - 1}
              onClick={() => setIdx((i) => Math.min(versions.length - 1, i + 1))}
              className="grid size-6 place-items-center rounded hover:bg-surface-2 disabled:opacity-40"
            >
              <ChevronRight className="size-3.5" />
            </button>
            {/* Only meaningful while looking at an older version. Reverting
                moves the pointer; later versions stay in the history. */}
            {onRevert && idx < versions.length - 1 && (
              <button
                onClick={() => onRevert(idx + 1)}
                title={`Make v${idx + 1} the current version (later versions are kept)`}
                className="ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-action hover:bg-surface-2"
              >
                <Undo2 className="size-3" /> Revert
              </button>
            )}
          </div>
        )}
      </div>

      {/* Runtime errors, reported by the artifact itself over postMessage. The
          model wrote this code and until now had no way to find out whether it
          ran; this is that channel surfaced.

          `allErrors`, not `errors`: the count and the Fix payload both use the
          merged list, so listing only the runtime half meant a pure bundle
          failure — "cannot resolve import framer-motion", the most common one —
          rendered as "1 error" above an empty list. */}
      <IssueStrip
        tone="danger"
        items={allErrors}
        label={allErrors.length === 1 ? "1 error" : `${allErrors.length} errors`}
        onFix={onFix}
      />

      {/* Separate strip, separate hue. The page in the frame below is rendering;
          these are the parts of it that have not been written yet. */}
      <IssueStrip
        tone="warning"
        items={notices}
        label={notices.length === 1 ? "Missing 1 file" : `Missing ${notices.length} files`}
        onFix={onFix}
      />


      <div className="min-h-0 flex-1 overflow-auto" ref={proseRef}>
        {tab === "diff" && prev ? (
          <div className="p-3">
            <DiffViewer oldText={prev.code} newText={artifact.code} />
          </div>
        ) : tab === "code" && editingCode && onSaveCode ? (
          <ArtifactCodeEditor
            code={artifact.code}
            path={active.path || undefined}
            onCancel={() => setEditingCode(false)}
            onAsk={
              onAskAboutSelection
                ? (prompt) => {
                    onAskAboutSelection(prompt);
                    setEditingCode(false);
                  }
                : undefined
            }
            onSave={(code) => {
              void onSaveCode(active.path, code);
              setEditingCode(false);
            }}
          />
        ) : tab === "code" ? (
          <div className="p-3">
            {onSaveCode && !streaming && idx === versions.length - 1 && (
              <div className="mb-2 flex justify-end">
                <button
                  onClick={() => setEditingCode(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-2xs text-muted-foreground transition-colors hover:border-action/40 hover:text-foreground"
                >
                  <Pencil className="size-3" /> Edit code
                </button>
              </div>
            )}
            <Markdown>{`\`\`\`${artifact.lang}\n${artifact.code}\n\`\`\``}</Markdown>
          </div>
        ) : canRun ? (
          // Exactly one live frame: expanded, the browser moves to the overlay
          // and this space says where it went. Two would each run the
          // artifact's scripts against the same storage namespace.
          expanded ? (
            <div className="grid h-full min-h-[300px] place-items-center p-6 text-center text-xs text-muted-foreground">
              <div>
                <p className="mb-2">Showing full screen.</p>
                <button
                  onClick={() => setExpanded(false)}
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:border-action/40 hover:text-foreground"
                >
                  <Minimize2 className="size-3" /> Exit full screen
                </button>
              </div>
            </div>
          ) : (
            browser
          )
        ) : artifact.type === "slides" ? (
          <SlidesView code={artifact.code} streaming={streaming} />
        ) : isProse(artifact.type) ? (
          <DocumentView code={artifact.code} streaming={streaming} />
        ) : artifact.type === "mermaid" ? (
          <div className="p-4" data-print-root>
            <MermaidBlock code={artifact.code} />
          </div>
        ) : (
          <div className="p-3" data-print-root>
            <Markdown>{`\`\`\`${artifact.lang}\n${artifact.code}\n\`\`\``}</Markdown>
          </div>
        )}
      </div>

      {/* Edit-in-place */}
      {onEdit && (
        <div className="border-t border-border p-2.5">
          {editing ? (
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && editText.trim()) {
                    onEdit(editText.trim());
                    setEditText("");
                    setEditing(false);
                  } else if (e.key === "Escape") setEditing(false);
                }}
                placeholder="Describe a change… (e.g. make the header sticky)"
                className="h-9 flex-1 rounded-lg border border-border bg-surface-2/50 px-3 text-sm outline-none focus:border-action/40"
              />
              <button
                onClick={() => {
                  if (editText.trim()) {
                    onEdit(editText.trim());
                    setEditText("");
                    setEditing(false);
                  }
                }}
                className="grid size-9 place-items-center rounded-lg bg-action text-action-foreground"
              >
                <Wand2 className="size-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setEditing(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-border py-2 text-sm text-muted-foreground transition-colors hover:border-action/40 hover:text-foreground"
            >
              <Wand2 className="size-4 text-action" /> Edit this artifact
            </button>
          )}
        </div>
      )}
      {expanded &&
        browser &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${artifact.title}, full screen`}
            className="fixed inset-0 z-[80] flex flex-col bg-background"
          >
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-sm">
              <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-action/10">
                <Code2 className="size-3.5 text-action" />
              </span>
              <span className="truncate font-medium">{artifact.title}</span>
              {allErrors.length > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-danger">
                  <AlertTriangle className="size-3" />
                  {allErrors.length === 1 ? "1 error" : `${allErrors.length} errors`}
                </span>
              )}
              <button
                onClick={() => setExpanded(false)}
                className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <Minimize2 className="size-3.5" /> Exit full screen
                <kbd className="ml-1 hidden rounded border border-border px-1 font-mono text-2xs sm:inline">Esc</kbd>
              </button>
            </div>
            <div className="min-h-0 flex-1">{browser}</div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** A plausible filename for an artifact that never had one. Mirrors `lib/chat/artifact-doc`. */
function defaultEntryFor(type: ArtifactType): string {
  if (type === "html") return "index.html";
  if (type === "svg") return "image.svg";
  return "App.jsx";
}

/**
 * One band of things that are wrong with the artifact.
 *
 * Two tones, because two different facts need telling apart and the old single
 * red strip could not: `danger` is "this did not run", `warning` is "this ran,
 * and here is what it is still missing". Both keep the icon beside the hue, per
 * the token rules in globals.css, so the distinction never rests on colour.
 *
 * The warning text is a sentence naming the file and the fix, not a stack line,
 * so it wraps instead of truncating into uselessness at the panel's 320px floor.
 */
function IssueStrip({
  tone,
  items,
  label,
  onFix,
}: {
  tone: "danger" | "warning";
  items: string[];
  label: string;
  onFix?: (errors: string[]) => void;
}) {
  if (items.length === 0) return null;
  const danger = tone === "danger";
  const Icon = danger ? AlertTriangle : FileWarning;
  return (
    <div
      className={cn(
        "border-b px-3 py-2",
        danger ? "border-danger/25 bg-danger/10" : "border-warning/25 bg-warning/10",
      )}
    >
      <div className="flex items-center gap-2">
        <Icon className={cn("size-3.5 shrink-0", danger ? "text-danger" : "text-warning")} />
        <span
          className={cn("text-2xs font-medium", danger ? "text-danger" : "text-warning")}
        >
          {label}
        </span>
        {onFix && (
          <button
            onClick={() => onFix(items)}
            className={cn(
              // 44px on touch, the original 27px once there is a pointer: the
              // panel is reachable from the mobile bottom sheet, where the
              // strip's own button was the last sub-target left in it.
              "ml-auto inline-flex min-h-11 shrink-0 items-center rounded-md border px-3 text-2xs transition-colors sm:min-h-0 sm:px-2 sm:py-1",
              danger
                ? "border-danger/30 text-danger hover:bg-danger/15"
                : "border-warning/30 text-warning hover:bg-warning/15",
            )}
          >
            Fix these
          </button>
        )}
      </div>
      <ul className="mt-1 space-y-0.5">
        {items.slice(0, 3).map((e) => (
          <li
            key={e}
            title={e}
            className={cn(
              "min-w-0 text-2xs",
              danger
                ? "truncate font-mono text-danger/80"
                : "break-words text-warning/90",
            )}
          >
            {e}
          </li>
        ))}
      </ul>
    </div>
  );
}

function IconBtn({
  children,
  title,
  onClick,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      // 44px on touch, 32px once there is a pointer: the toolbar is reachable
      // from the mobile bottom sheet, where 32px is under the minimum target.
      className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground sm:size-8"
    >
      {children}
    </button>
  );
}

function TabBtn({
  children,
  active,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-1",
        active && "bg-surface shadow-sm",
      )}
    >
      {children}
    </button>
  );
}
