"use client";

/**
 * What this chat has made, as it looks and works.
 *
 * One bar: which file, which version of it, the thing itself or its source,
 * for which screen. The rest is in one menu. A page shows its source while it
 * is written, line by line, and itself when it is finished: loading half of one
 * again and again is mostly a white flicker.
 */

import * as React from "react";
import {
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  Code2,
  Copy,
  CopyPlus,
  Download,
  Expand,
  ExternalLink,
  Eye,
  FileDiff as FileDiffIcon,
  FolderDown,
  MoreHorizontal,
  MousePointerClick,
  PanelsTopLeft,
  Pencil,
  Printer,
  RotateCw,
  SquareTerminal,
} from "lucide-react";
import { AtWorkOver } from "@/components/browser/at-work";
import { PageConsole, PickHint } from "@/components/browser/console";
import { Pages } from "@/components/browser/pages";
import { SizeMenu } from "@/components/browser/size-menu";
import { usePages } from "@/components/browser/use-pages";
import { DocumentView, SlidesView } from "@/components/chat/document-view";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { newestOf, useGrowing, type FileVersion, type MadeFile } from "@/components/chat/hooks/use-chat-files";
import { useOwnTab } from "@/components/chat/hooks/use-own-tab";
import { SourceEditor } from "@/components/chat/panes/source-editor";
import { FileDiff } from "@/components/conversation/diff";
import { Source } from "@/components/markdown";
import { MermaidBlock } from "@/components/mermaid";
import { Empty } from "@/components/page/states";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { isExecutable, printModeFor, type ArtifactType } from "@/lib/chat/artifact-sandbox";
import { downloadName, fileSlug } from "@/lib/chat/document";
import { entryPathOf, isShown } from "@/lib/chat/file-kinds";
import { fileName, saveFile } from "@/lib/chat/files/save";
import { waitsFor } from "@/lib/chat/page-ready";
import { printClientScript, printRenderedNode, requestFramePrint } from "@/lib/chat/print";
import { uuid } from "@/lib/chat/types";
import { cn, timeAgo } from "@/lib/utils";
import { ofLogs, ofThing, type PointedAt } from "@/lib/workbench/context";

export interface PreviewPaneProps {
  conversationId: string | null;
  files: MadeFile[];
  /** How often they were read. */
  reads: number;
  /** The file on screen. */
  path: string | null;
  /** The person chose it, so it stays. */
  picked: boolean;
  /** The version of it. Null is the newest. */
  version: number | null;
  onLook: (path: string, version?: number | null) => void;
  /** Atlas is at work: what is not there yet is not missing. */
  busy: boolean;
  onRestore: (path: string, version: number) => void;
  onKeep: (path: string, code: string) => void;
  /** Ask Atlas something, as if it was typed. */
  onAsk: (text: string) => void;
  /** Something of the page goes into the message. */
  onPoint: (what: PointedAt) => void;
  onFix: (items: string[], what: string, broken: boolean) => void;
  /** What went wrong in the newest version. */
  onErrors: (errors: string[]) => void;
  /** All of it into a new chat. */
  onCopy: () => void;
}

export function PreviewPane(p: PreviewPaneProps) {
  return (
    <div className="relative h-full">
      <Made {...p} />
      <AtWorkOver owner={p.conversationId} />
    </div>
  );
}

function Made(p: PreviewPaneProps) {
  const all = useGrowing(p.conversationId, p.files, p.reads);
  const file = all.find((f) => f.path === p.path) ?? all.find((f) => f.path === entryPathOf(all.map((x) => x.path)));
  // A page whose stylesheet is only now being written cannot be shown yet, and what is being written can.
  const next = p.busy && file && !p.picked && !isGrowing(file) && lacking(file, all).length ? all.find(isGrowing) : undefined;
  if (next) return <Shown {...p} files={all} file={next} version={null} />;
  if (file) return <Shown {...p} files={all} file={file} />;
  return (
    <div className="grid h-full place-items-center">
      {p.busy ? (
        <Empty icon={PanelsTopLeft} title="On its way">
          What Atlas makes shows here from its first line on.
        </Empty>
      ) : (
        <Empty icon={PanelsTopLeft} title="Nothing to preview yet">
          Ask for a web page, a small app, a document or slides, and it shows here while Atlas makes it.
        </Empty>
      )}
    </div>
  );
}

const isGrowing = (f: MadeFile) => newestOf(f).complete === false;
/** As it was last finished. */
const finished = (f: MadeFile) => f.versions.findLast((v) => v.complete !== false);
const contents = (files: readonly MadeFile[]) =>
  new Map(
    files.flatMap((f) => {
      const v = finished(f);
      return v ? [[f.path, v.code] as const] : [];
    }),
  );
/** What a page asks for that is not finished. */
const lacking = (file: MadeFile, all: readonly MadeFile[]) => (isExecutable(newestOf(file).type) ? waitsFor(file.path, newestOf(file).code, contents(all)) : []);

interface Draft {
  before: string;
  text: string;
}
const NO_TROUBLE = { errors: [] as string[], warnings: [] as string[] };

function Shown({ files, file, version, onLook, busy, onRestore, onKeep, onAsk, onPoint, onFix, onErrors, onCopy }: PreviewPaneProps & { file: MadeFile }) {
  const { path, versions } = file;
  const picked = version === null ? -1 : versions.findIndex((v) => v.number === version);
  const at = picked < 0 ? versions.length - 1 : picked;
  const shown = versions[at];
  const newest = at === versions.length - 1;
  const growing = shown.complete === false;

  const runs = isExecutable(shown.type);
  // Not before all of it is there. Kept a moment after its last line, a page
  // also gets the name under which it saves things: run before that, it would
  // load twice.
  const early = runs && (growing || (busy && newest && (!file.id || lacking(file, files).length > 0)));
  const [source, setSource] = React.useState(false);
  const [changes, setChanges] = React.useState(false);
  // A stylesheet has nothing to show but its text.
  const asSource = source || !isShown(path) || early;
  const before = versions.slice(0, at).findLast((v) => !v.elsewhere === !shown.elsewhere);

  /** What was typed and not saved, by file: looking at another one does not lose it. */
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const draft = newest && asSource ? drafts[path] : undefined;
  const setDraft = (d: Draft | null) =>
    setDrafts((all) => {
      const { [path]: _gone, ...rest } = all;
      return d ? { ...rest, [path]: d } : rest;
    });

  // ── The page ───────────────────────────────────────────────────────────────

  // The frame has no address of its own, so it is told where to find Atlas's.
  // Only the browser knows, and the page waits until it does.
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  /** Every file as it is now, and the one on screen as it was in the version looked at. */
  const project = useProject(files, file, shown, runs && !early);
  const start = React.useMemo(() => ({ kind: "project" as const, path, hash: "" }), [path]);
  const view = usePages(start, (thing, at) => onPoint(ofThing(uuid(), thing, at)));
  const [log, setLog] = React.useState(false);
  const ours = view.page.kind === "project";
  const head = React.useMemo(() => (file.id ? storageClientScript() : "") + errorClientScript() + printClientScript(), [file.id]);

  const [build, setBuild] = React.useState(NO_TROUBLE);
  const [thrown, setThrown] = React.useState<string[]>(NO_TROUBLE.errors);
  React.useEffect(() => {
    if (runs) return;
    setBuild(NO_TROUBLE);
    setThrown(NO_TROUBLE.errors);
  }, [runs, path]);
  const errors = React.useMemo(() => [...build.errors, ...thrown], [build.errors, thrown]);
  const quiet = busy || growing;
  const trouble = quiet ? null : errors.length ? { items: errors, broken: true } : build.warnings.length ? { items: build.warnings, broken: false } : null;

  const report = React.useRef(onErrors);
  report.current = onErrors;
  React.useEffect(() => {
    if (!quiet && newest && errors.length) report.current(errors);
  }, [quiet, newest, errors]);

  // ── What can be done with it ───────────────────────────────────────────────

  const openTab = useOwnTab(project, path);
  const saveAs = downloadName(path, files.length === 1 ? shown.title : path);
  const body = React.useRef<HTMLDivElement>(null);
  const printMode = asSource ? null : printModeFor(shown.type);
  const print = () => {
    if (printMode === "frame") {
      if (view.frame.current) requestFramePrint(view.frame.current);
      return;
    }
    const page = body.current?.querySelector<HTMLElement>("[data-print-root]");
    if (page) printRenderedNode(page, shown.title, shown.type === "slides" ? "slides" : "document");
  };
  const copy = () =>
    void navigator.clipboard.writeText(shown.code).then(
      () => toast("Copied"),
      () => toast("This browser did not allow copying.", { tone: "error" }),
    );
  const downloadAll = async () => {
    const { downloadZip } = await import("@/lib/chat/zip");
    downloadZip(
      files.map((f) => ({ path: f.path, content: newestOf(f).code })).filter((f) => f.content),
      fileSlug(shown.title, "atlas-project"),
    );
  };

  // What is being written is watched at its end, until the person scrolls away from it.
  const away = React.useRef(false);
  React.useEffect(() => {
    if (!growing) away.current = false;
    else if (body.current && !away.current) body.current.scrollTop = body.current.scrollHeight;
  }, [growing, shown.code]);

  /** Followed a link: the page on screen is no longer the file that was picked. */
  const elsewhere = view.page.kind === "project" ? (view.page.path !== path ? view.page.path : null) : view.page.kind === "web" ? view.page.url : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
        {runs && !asSource && (
          <>
            {view.back && (
              <IconButton label="Back" onClick={view.back}>
                <ArrowLeft />
              </IconButton>
            )}
            <IconButton label="Reload" onClick={view.reload}>
              <RotateCw />
            </IconButton>
          </>
        )}
        {elsewhere && !asSource ? (
          <span className="min-w-0 truncate px-2 text-sm" title={elsewhere}>
            {elsewhere}
          </span>
        ) : (
          <>
            <FileMenu files={files} path={path} title={shown.title} drafts={drafts} onPick={onLook} />
            {versions.length > 1 && <VersionMenu versions={versions} at={at} onPick={(v) => onLook(path, v)} />}
          </>
        )}
        <span className="flex-1" />
        {asSource && before && !draft && (
          <IconButton label="What changed" on={changes} onClick={() => setChanges((c) => !c)}>
            <FileDiffIcon />
          </IconButton>
        )}
        {asSource && newest && !quiet && !draft && (
          <IconButton
            label="Edit"
            onClick={() => {
              setChanges(false);
              setDraft({ before: shown.code, text: shown.code });
            }}
          >
            <Pencil />
          </IconButton>
        )}
        {isShown(path) && (
          <div role="group" aria-label="Show" className="mx-0.5 flex shrink-0 gap-0.5 rounded-lg bg-surface-2 p-0.5 [&_button]:size-7 [&_button]:rounded-md">
            <IconButton label="Preview" on={!asSource} disabled={early} onClick={() => setSource(false)} className={cn(!asSource && "!bg-background")}>
              <Eye />
            </IconButton>
            <IconButton label="Code" on={asSource} onClick={() => setSource(true)} className={cn(asSource && "!bg-background")}>
              <Code2 />
            </IconButton>
          </div>
        )}
        {runs && !asSource && ours && (
          <IconButton label={view.picking ? "Stop pointing" : "Point at something"} on={view.picking || undefined} onClick={() => view.setPicking(!view.picking)}>
            <MousePointerClick />
          </IconButton>
        )}
        {runs && !asSource && <SizeMenu size={view.size} onSize={view.setSize} />}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <span>
              <IconButton label="More">
                <MoreHorizontal />
              </IconButton>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {runs && (
              <DropdownMenuItem onSelect={() => !openTab() && toast("There is no room left in this browser to hand it over. Download it instead.", { tone: "error" })}>
                <ExternalLink /> Open in a new tab
              </DropdownMenuItem>
            )}
            {runs && !asSource && ours && (
              <DropdownMenuItem onSelect={() => setLog((o) => !o)}>
                <SquareTerminal /> {log ? "Close the console" : "Console"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void body.current?.requestFullscreen?.().catch(() => {})}>
              <Expand /> Fill the screen
            </DropdownMenuItem>
            {printMode && (
              <DropdownMenuItem onSelect={print}>
                <Printer /> Print or save as PDF
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={copy}>
              <Copy /> Copy the source
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => saveFile(shown.code, saveAs, "text/plain")}>
              <Download /> Download {saveAs}
            </DropdownMenuItem>
            {files.length > 1 && (
              <DropdownMenuItem onSelect={() => void downloadAll()}>
                <FolderDown /> Download all {files.length} files
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={busy} onSelect={onCopy}>
              <CopyPlus /> Continue in a new chat
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!newest && (
        <Line actions={[{ label: "Restore it", onClick: () => shown.number && onRestore(path, shown.number), disabled: busy }, { label: "Show the newest", onClick: () => onLook(path) }]}>
          You are looking at version {shown.number}.
        </Line>
      )}
      {trouble && newest && <Trouble key={trouble.items[0]} {...trouble} onFix={() => onFix(trouble.items, shown.title || path, trouble.broken)} />}

      {view.picking && !asSource && <PickHint />}

      <div
        ref={body}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          away.current = scrollHeight - scrollTop - clientHeight > 80;
        }}
        className="min-h-0 flex-1 overflow-auto bg-background"
      >
        {/* It keeps running behind its source: going back finds it as it was left. */}
        {project && (
          <div className={cn("h-full", asSource && "hidden")}>
            <Pages view={view} project={project} origin={origin} head={head} onBuild={setBuild} onRuntimeErrors={setThrown} />
          </div>
        )}
        {asSource ? (
          draft ? (
            <SourceEditor
              key={path}
              path={path}
              text={draft.text}
              onText={(text) => setDraft({ ...draft, text })}
              before={draft.before}
              changed={draft.before !== shown.code}
              onSave={() => {
                onKeep(path, draft.text);
                setDraft(null);
              }}
              onClose={() => setDraft(null)}
              onAsk={(text) => {
                setDraft(null);
                onAsk(text);
              }}
            />
          ) : changes && before ? (
            <FileDiff before={before.code} after={shown.code} className="min-h-full" />
          ) : (
            <Source text={shown.code} lang={shown.lang} growing={growing} />
          )
        ) : shown.type === "slides" ? (
          <SlidesView code={shown.code} streaming={growing} />
        ) : shown.type === "mermaid" ? (
          <div className="p-4" data-print-root>
            <MermaidBlock code={shown.code} />
          </div>
        ) : (
          !runs && <DocumentView code={shown.code} streaming={growing} />
        )}
      </div>
      {log && runs && !asSource && ours && <PageConsole logs={view.logs} onClear={view.clearLogs} onClose={() => setLog(false)} onAdd={() => onPoint(ofLogs(uuid(), view.logs, path))} />}
    </div>
  );
}

/** What the page is put together from. The same object while none of it changed: a new one loads the page again. */
function useProject(files: MadeFile[], file: MadeFile, shown: FileVersion, runs: boolean): ArtifactProject | null {
  return React.useMemo(() => {
    if (!runs) return null;
    const code = new Map<string, string>();
    const types = new Map<string, ArtifactType>();
    for (const f of files) {
      // One that is being written anew is used as it was: every few words of it would load the page again.
      const v = f.path === file.path ? shown : finished(f);
      if (!v) continue;
      code.set(f.path, v.code);
      types.set(f.path, v.type);
    }
    return { files: code, types, lang: shown.lang, title: shown.title, artifactId: file.id ?? null };
  }, [files, file.path, file.id, shown, runs]);
}

const PICK =
  "flex h-8 min-w-0 items-center gap-1 rounded-lg px-2 text-sm transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2";

function FileMenu({ files, path, title, drafts, onPick }: { files: MadeFile[]; path: string; title: string; drafts: Record<string, Draft>; onPick: (path: string) => void }) {
  // The only one there is goes by what it calls itself. Among several it is the file that has to be told apart.
  if (files.length < 2) {
    return (
      <span className="min-w-0 truncate px-2 text-sm" title={path}>
        {title === path ? fileName(path) : title}
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={PICK} aria-label={`File: ${path}`}>
        <span className="truncate">{fileName(path)}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup value={path} onValueChange={onPick}>
          {files.map((f) => (
            <DropdownMenuRadioItem key={f.path} value={f.path}>
              <span className="min-w-0 flex-1 truncate">{f.path}</span>
              {drafts[f.path] && drafts[f.path].text !== drafts[f.path].before && <span className="shrink-0 text-xs text-muted-foreground">Not saved</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function VersionMenu({ versions, at, onPick }: { versions: FileVersion[]; at: number; onPick: (version: number | null) => void }) {
  // One that is being written is not kept as a version yet, and is told apart by that.
  const name = (v: FileVersion) => (v.number ? `Version ${v.number}` : "Now");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(PICK, "shrink-0 text-muted-foreground")} aria-label={`${name(versions[at])} of ${versions.length}`}>
        <span className="tnum">{name(versions[at])}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={String(at)} onValueChange={(v) => onPick(Number(v) === versions.length - 1 ? null : (versions[Number(v)].number ?? null))}>
          {versions
            .map((v, i) => (
              <DropdownMenuRadioItem key={i} value={String(i)}>
                <span className="tnum flex-1">
                  {name(v)}
                  {v.elsewhere && <span className="ml-1.5 text-xs text-muted-foreground">other answer</span>}
                </span>
                {v.at && <span className="text-xs text-muted-foreground">{timeAgo(v.at)}</span>}
              </DropdownMenuRadioItem>
            ))
            .reverse()}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One line between the bar and the page. */
function Line({ icon, children, actions }: { icon?: React.ReactNode; children: React.ReactNode; actions: { label: string; onClick: () => void; disabled?: boolean }[] }) {
  return (
    <div role="status" className="flex min-h-10 shrink-0 items-center gap-2 border-b border-border bg-surface py-1 pl-3 pr-1.5 text-sm">
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
      {actions.map((a) => (
        <button
          key={a.label}
          type="button"
          onClick={a.onClick}
          disabled={a.disabled}
          className="h-8 shrink-0 rounded-lg px-2 font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40"
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

/** What is wrong with the page: that something is, and on a click what. */
function Trouble({ items, broken, onFix }: { items: string[]; /** Or only something it asks for that is not there. */ broken: boolean; onFix: () => void }) {
  const [open, setOpen] = React.useState(false);
  const more = items.length - 1;
  return (
    <Line icon={<CircleAlert className={cn("size-4 shrink-0", broken ? "text-danger" : "text-warning")} aria-hidden />} actions={[{ label: broken ? "Fix it" : "Make it", onClick: onFix }]}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="block w-full min-w-0 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
        {(open || !broken) && (
          <>
            {(open ? items : items.slice(0, 1)).map((t) => (
              <span key={t} className={cn("block text-muted-foreground", open ? "break-words" : "truncate")}>
                {t}
              </span>
            ))}
            {!open && more > 0 && <span className="text-xs text-muted-foreground">and {more} more</span>}
          </>
        )}
        {broken && !open && <span className="block truncate text-muted-foreground">Something in it does not work.</span>}
      </button>
    </Line>
  );
}
