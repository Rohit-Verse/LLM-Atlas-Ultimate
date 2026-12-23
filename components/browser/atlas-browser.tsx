"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ExternalLink,
  FileCode2,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Search,
  Smartphone,
  Tablet,
  Expand,
} from "lucide-react";
import { Markdown } from "@/components/markdown";
import { useArtifactDoc, type ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { cn } from "@/lib/utils";
import {
  canGoBack,
  canGoForward,
  currentPage,
  displayAddress,
  fallbackSearchUrl,
  goBack,
  goForward,
  isLocalUrl,
  parseAddress,
  pushPage,
  replacePage,
  resolveProjectLink,
  startHistory,
  unwrapTrackingLink,
  type BrowserHistory,
  type BrowserPage,
} from "@/lib/browser/address";
import { attachArtifactBridge, attachArtifactErrorListener, savedLocalStorage } from "@/lib/chat/artifact-bridge";
import { attachArtifactNavListener, navClientScript, sendFrameHash } from "@/lib/chat/artifact-nav";
import { ARTIFACT_SANDBOX } from "@/lib/chat/artifact-sandbox";
import type { WebSource } from "@/lib/chat/types";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";

/**
 * Preview widths. The device frame is host-side only: the width changes, the
 * document does not, so a page that responds to its viewport responds to this.
 */
export const VIEWPORTS = {
  desktop: { label: "Desktop", width: "100%", icon: Monitor },
  tablet: { label: "Tablet", width: 768, icon: Tablet },
  phone: { label: "Phone", width: 390, icon: Smartphone },
} as const;

export type ViewportId = keyof typeof VIEWPORTS;

/**
 * Pages from the open web are their own origin, so they get the ordinary
 * capabilities a browser tab has. This is NOT the artifact sandbox: model code
 * never runs here, only the site the user asked for, and a cross-origin page
 * cannot reach Atlas whatever its flags. Atlas's own origin is refused before
 * it gets here, since `allow-scripts` + `allow-same-origin` on a same-origin
 * document would be no sandbox at all.
 */
const WEB_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";

export interface AtlasBrowserProps {
  /** The project being previewed. Null for a plain web browser. */
  project: ArtifactProject | null;
  /** The page the project opens on, or the URL a plain browser starts at. */
  start: BrowserPage;
  origin: string;
  /** Head scripts for project pages (storage, errors, print). Navigation is added here. */
  head: string;
  /** Receives the project frame, for printing. */
  frameRef?: React.MutableRefObject<HTMLIFrameElement | null>;
  /** The current project page's bundle problems. */
  onBuild?: (r: { errors: string[]; warnings: string[] }) => void;
  /** Errors the running page reported. */
  onRuntimeErrors?: (errors: string[]) => void;
  /** Open the project in its own browser tab. */
  onOpenTab?: () => void;
  /** Expanded over the whole window. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  /**
   * The host already shows "open in a tab" and "full screen" for the project
   * (the artifact panel's header), so the bar leaves them out until expanded,
   * where the panel header is not on screen.
   */
  hostActions?: boolean;
  className?: string;
}

/**
 * The Atlas browser: an address bar, Back / Forward / Reload, device widths,
 * and three kinds of page — the project being built, the web, and search.
 *
 * Built for what a hosted web app can honestly do. A project page runs in the
 * artifact sandbox exactly as before; links between its pages are followed by
 * the host. A web page is framed when its headers allow embedding; most large
 * sites refuse, and for those the browser shows a reader view fetched through
 * the server (the same guarded route `web_fetch` uses) with a one-click
 * "open in a tab". Pages on the user's own machine — a dev server — are framed
 * directly, since the server is not allowed to reach them and the user's
 * browser is.
 */
export function AtlasBrowser({
  project,
  start,
  origin,
  head,
  frameRef,
  onBuild,
  onRuntimeErrors,
  onOpenTab,
  expanded = false,
  onToggleExpanded,
  hostActions = false,
  className,
}: AtlasBrowserProps) {
  const [history, setHistory] = React.useState<BrowserHistory>(() => startHistory(start));
  const [viewport, setViewport] = React.useState<ViewportId>("desktop");
  const [reloadKey, setReloadKey] = React.useState(0);
  const [title, setTitle] = React.useState("");
  const rootRef = React.useRef<HTMLDivElement>(null);
  const localFrame = React.useRef<HTMLIFrameElement | null>(null);
  const projectFrame = frameRef ?? localFrame;

  // A new start page (another file picked in the panel, another project) is a
  // new session: the old history belongs to something no longer on screen.
  const startKey = displayAddress(start);
  React.useEffect(() => {
    setHistory(startHistory(start));
    setTitle("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);

  const page = currentPage(history);
  const projectPaths = React.useMemo(() => (project ? [...project.files.keys()] : []), [project]);

  const navigate = React.useCallback((next: BrowserPage) => {
    setHistory((h) => pushPage(h, next));
    setTitle("");
  }, []);

  /** Back / Forward. Within one hash-routed page, move its fragment instead of rebuilding it. */
  const step = (dir: -1 | 1) => {
    const next = dir < 0 ? goBack(history) : goForward(history);
    if (next === history) return;
    const from = currentPage(history);
    const to = currentPage(next);
    if (from.kind === "project" && to.kind === "project" && from.path === to.path && projectFrame.current) {
      sendFrameHash(projectFrame.current, to.hash);
    }
    setHistory(next);
  };

  const reload = React.useCallback(() => setReloadKey((k) => k + 1), []);

  // Keyboard, as in any browser: Alt+←/→ and Ctrl/⌘+R while focus is in the chrome.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey && e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
      e.preventDefault();
      reload();
    }
  };

  const [presenting, setPresenting] = React.useState(false);
  React.useEffect(() => {
    const sync = () => setPresenting(document.fullscreenElement === rootRef.current && !!rootRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const present = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  };

  const openExternally = () => {
    if (page.kind === "web") window.open(page.url, "_blank", "noopener,noreferrer");
    else if (page.kind === "search")
      window.open(`https://duckduckgo.com/?q=${encodeURIComponent(page.query)}`, "_blank", "noopener,noreferrer");
    else onOpenTab?.();
  };
  const hideHostActions = hostActions && !expanded;
  const canOpenExternally =
    page.kind === "web" ||
    (page.kind === "search" && !!page.query) ||
    (page.kind === "project" && !!onOpenTab && !hideHostActions);

  const width = VIEWPORTS[viewport].width;

  return (
    <div
      ref={rootRef}
      onKeyDown={onKeyDown}
      className={cn("flex h-full min-h-0 flex-col bg-surface", className)}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
        <ChromeBtn title="Back (Alt+←)" disabled={!canGoBack(history)} onClick={() => step(-1)}>
          <ArrowLeft className="size-4" />
        </ChromeBtn>
        <ChromeBtn title="Forward (Alt+→)" disabled={!canGoForward(history)} onClick={() => step(1)}>
          <ArrowRight className="size-4" />
        </ChromeBtn>
        <ChromeBtn title="Reload" onClick={reload}>
          <RotateCw className="size-4" />
        </ChromeBtn>

        <AddressBar page={page} title={title} projectPaths={projectPaths} onGo={navigate} />

        <div className="hidden items-center rounded-lg border border-border bg-surface-2/60 p-0.5 sm:inline-flex">
          {(Object.keys(VIEWPORTS) as ViewportId[]).map((id) => {
            const V = VIEWPORTS[id];
            const Icon = V.icon;
            return (
              <button
                key={id}
                onClick={() => setViewport(id)}
                title={V.label}
                aria-label={`Show at ${V.label} width`}
                aria-pressed={viewport === id}
                className={cn(
                  "grid size-6 place-items-center rounded transition-colors",
                  viewport === id ? "bg-surface-3 text-action" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>

        {canOpenExternally && (
          <ChromeBtn
            title={page.kind === "project" ? "Open in a new browser tab" : "Open this page in a new tab"}
            onClick={openExternally}
          >
            <ExternalLink className="size-4" />
          </ChromeBtn>
        )}
        {onToggleExpanded && !hideHostActions && (
          <ChromeBtn title={expanded ? "Exit full screen (Esc)" : "Full screen"} onClick={onToggleExpanded}>
            {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </ChromeBtn>
        )}
        {(expanded || !onToggleExpanded) && (
          <ChromeBtn title={presenting ? "Leave presentation (Esc)" : "Present: fill the whole screen"} onClick={present}>
            <Expand className="size-4" />
          </ChromeBtn>
        )}
      </div>

      <div
        className={cn(
          "relative min-h-0 flex-1",
          viewport !== "desktop" && "grid place-items-start justify-center overflow-auto bg-surface-2/40 p-4",
        )}
      >
        <div
          style={viewport === "desktop" ? undefined : { width }}
          className={cn(
            "h-full min-h-[300px]",
            viewport === "desktop"
              ? "w-full"
              : "h-[min(100%,860px)] min-h-[420px] overflow-hidden rounded-xl border border-border shadow-lg",
          )}
        >
          {page.kind === "project" ? (
            project ? (
              <ProjectPage
                key={`${page.path}:${reloadKey}`}
                project={project}
                page={page}
                origin={origin}
                head={head}
                frameRef={projectFrame}
                onBuild={onBuild}
                onRuntimeErrors={onRuntimeErrors}
                onTitle={setTitle}
                onNavigate={navigate}
                onHash={(hash) => setHistory((h) => {
                  const cur = currentPage(h);
                  if (cur.kind !== "project" || cur.hash === hash) return h;
                  return pushPage(h, { ...cur, hash });
                })}
              />
            ) : (
              <Notice icon={FileCode2} title="No project open">
                Type an address above to browse the web.
              </Notice>
            )
          ) : page.kind === "web" ? (
            <WebPage
              key={`${page.url}:${reloadKey}`}
              url={page.url}
              onNavigate={navigate}
              onTitle={setTitle}
              onRedirect={(url) => setHistory((h) => replacePage(h, { kind: "web", url }))}
            />
          ) : (
            <SearchPage key={`${page.query}:${reloadKey}`} query={page.query} onNavigate={navigate} />
          )}
        </div>
      </div>
    </div>
  );
}

function AddressBar({
  page,
  title,
  projectPaths,
  onGo,
}: {
  page: BrowserPage;
  title: string;
  projectPaths: string[];
  onGo: (page: BrowserPage) => void;
}) {
  const shown = displayAddress(page);
  const [text, setText] = React.useState(shown);
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);

  const Icon = page.kind === "project" ? FileCode2 : page.kind === "search" ? Search : Globe;
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-surface-2/50 px-2.5 focus-within:border-action/40"
      onSubmit={(e) => {
        e.preventDefault();
        const next = parseAddress(text, projectPaths);
        if (next) onGo(next);
        (e.currentTarget.querySelector("input") as HTMLInputElement | null)?.blur();
      }}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setText(shown);
            e.currentTarget.blur();
          }
        }}
        title={title || shown}
        aria-label="Address"
        spellCheck={false}
        autoComplete="off"
        placeholder="Search or type a URL"
        className="h-8 min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:font-sans placeholder:text-muted-foreground"
      />
    </form>
  );
}

function ProjectPage({
  project,
  page,
  origin,
  head,
  frameRef,
  onBuild,
  onRuntimeErrors,
  onTitle,
  onNavigate,
  onHash,
}: {
  project: ArtifactProject;
  page: Extract<BrowserPage, { kind: "project" }>;
  origin: string;
  head: string;
  frameRef: React.MutableRefObject<HTMLIFrameElement | null>;
  onBuild?: AtlasBrowserProps["onBuild"];
  onRuntimeErrors?: AtlasBrowserProps["onRuntimeErrors"];
  onTitle: (t: string) => void;
  onNavigate: (p: BrowserPage) => void;
  onHash: (hash: string) => void;
}) {
  const fullHead = head + navClientScript();
  const { frameDoc, errors, warnings, missing } = useArtifactDoc({
    project,
    page: page.path,
    origin,
    head: fullHead,
    early: project.artifactId ? () => savedLocalStorage(project.artifactId!) : undefined,
  });

  const report = React.useRef({ onBuild, onRuntimeErrors, onTitle, onNavigate, onHash });
  report.current = { onBuild, onRuntimeErrors, onTitle, onNavigate, onHash };

  React.useEffect(() => {
    report.current.onBuild?.({ errors, warnings });
  }, [errors, warnings]);

  // The latest page entry, read by the nav listener without re-binding it.
  const pageRef = React.useRef(page);
  pageRef.current = page;

  const [frame, setFrame] = React.useState<HTMLIFrameElement | null>(null);
  const bindFrame = React.useCallback(
    (el: HTMLIFrameElement | null) => {
      frameRef.current = el;
      setFrame(el);
    },
    [frameRef],
  );

  React.useEffect(() => {
    if (!frame || !project.artifactId) return;
    return attachArtifactBridge(frame, project.artifactId);
  }, [frame, project.artifactId, frameDoc]);

  React.useEffect(() => {
    const found: string[] = [];
    report.current.onRuntimeErrors?.([]);
    // Half-written code throws constantly and none of it means anything.
    if (!frame || !frameDoc || project.streaming) return;
    return attachArtifactErrorListener(frame, (e) => {
      const text = e.line ? `${e.message} (line ${e.line})` : e.message;
      if (found.includes(text)) return;
      found.push(text);
      report.current.onRuntimeErrors?.([...found]);
    });
  }, [frame, frameDoc, project.streaming]);

  React.useEffect(() => {
    if (!frame) return;
    return attachArtifactNavListener(frame, (m) => {
      const cur = pageRef.current;
      if (m.kind === "open") {
        const next = resolveProjectLink(cur.path, m.href);
        if (next) report.current.onNavigate(next);
        return;
      }
      if (m.title) report.current.onTitle(m.title);
      if (m.initial) {
        // A freshly built page starts at no fragment; restore the entry's.
        if (cur.hash && m.hash !== cur.hash) sendFrameHash(frame, cur.hash);
        return;
      }
      report.current.onHash(m.hash);
    });
  }, [frame]);

  if (missing) {
    const pages = [...project.files.keys()].filter((p) => /\.(html?|jsx|tsx)$/i.test(p));
    return (
      <Notice icon={FileCode2} title={`No page ${page.path} in this project`}>
        {pages.length > 0 && (
          <span className="mt-2 flex flex-wrap justify-center gap-1.5">
            {pages.map((p) => (
              <button
                key={p}
                onClick={() => onNavigate({ kind: "project", path: p, hash: "" })}
                className="rounded-md border border-border px-2 py-1 font-mono text-2xs hover:border-action/40 hover:text-foreground"
              >
                {p}
              </button>
            ))}
          </span>
        )}
      </Notice>
    );
  }

  if (!frameDoc) return <div className="h-full min-h-[300px] w-full bg-white" />;
  return (
    <iframe
      ref={bindFrame}
      title={project.title}
      srcDoc={frameDoc}
      // Deliberately no `allow-same-origin`: it would hand model-generated code
      // the parent's storage. See `ARTIFACT_SANDBOX`.
      sandbox={ARTIFACT_SANDBOX}
      allow="fullscreen"
      allowFullScreen
      className="h-full min-h-[300px] w-full border-0 bg-white"
    />
  );
}

type WebState =
  | { phase: "checking" }
  | { phase: "frame"; url: string; local: boolean }
  | { phase: "reader"; url: string; reason: string }
  | { phase: "self" }
  | { phase: "error"; message: string };

function WebPage({
  url,
  onNavigate,
  onTitle,
  onRedirect,
}: {
  url: string;
  onNavigate: (p: BrowserPage) => void;
  onTitle: (t: string) => void;
  onRedirect: (url: string) => void;
}) {
  const [state, setState] = React.useState<WebState>({ phase: "checking" });
  const cb = React.useRef({ onTitle, onRedirect });
  cb.current = { onTitle, onRedirect };

  React.useEffect(() => {
    let alive = true;
    let sameOrigin = false;
    try {
      sameOrigin = new URL(url).origin === window.location.origin;
    } catch {
      setState({ phase: "error", message: "That is not a valid address." });
      return;
    }
    if (sameOrigin) {
      setState({ phase: "self" });
      return;
    }
    if (isLocalUrl(url)) {
      setState({ phase: "frame", url, local: true });
      return;
    }
    setState({ phase: "checking" });
    void (async () => {
      try {
        const res = await fetch("/api/v1/browse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        const j = (await res.json()) as {
          url?: string;
          frameable?: boolean;
          title?: string;
          error?: string;
        };
        if (!alive) return;
        if (!res.ok) {
          setState({ phase: "error", message: j.error ?? "The page could not be reached." });
          return;
        }
        const final = j.url ?? url;
        if (j.title) cb.current.onTitle(j.title);
        if (final !== url) cb.current.onRedirect(final);
        setState(
          j.frameable
            ? { phase: "frame", url: final, local: false }
            : { phase: "reader", url: final, reason: "This site does not allow itself to be shown inside another page." },
        );
      } catch {
        if (alive) setState({ phase: "error", message: "The page could not be reached." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  if (state.phase === "checking")
    return (
      <div className="grid h-full min-h-[300px] place-items-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-label="Loading" />
      </div>
    );
  if (state.phase === "self")
    return (
      <Notice icon={Globe} title="That is Atlas itself">
        Atlas pages open in their own tab.
        <OpenTabLink url={url} />
      </Notice>
    );
  if (state.phase === "error")
    return (
      <Notice icon={Globe} title="Could not open this page">
        {state.message}
        <OpenTabLink url={url} />
      </Notice>
    );
  if (state.phase === "reader") return <ReaderPage url={state.url} reason={state.reason} onNavigate={onNavigate} />;
  return (
    <div className="flex h-full min-h-[300px] flex-col">
      {state.local && (
        <p className="border-b border-border bg-surface-2/50 px-3 py-1.5 text-2xs text-muted-foreground">
          A page on your own machine. If it stays blank, it refuses to be embedded —{" "}
          <a href={state.url} target="_blank" rel="noreferrer" className="text-action hover:underline">
            open it in a tab
          </a>
          .
        </p>
      )}
      <iframe
        title={url}
        src={state.url}
        sandbox={WEB_SANDBOX}
        allow="fullscreen; clipboard-write"
        allowFullScreen
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}

/** Follow a link inside reader or search content within the browser. */
function linkHandler(base: string, onNavigate: (p: BrowserPage) => void) {
  return (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    let abs: URL;
    try {
      abs = new URL(href, base);
    } catch {
      return;
    }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return;
    e.preventDefault();
    onNavigate({ kind: "web", url: unwrapTrackingLink(abs.toString()) });
  };
}

function ReaderPage({
  url,
  reason,
  onNavigate,
}: {
  url: string;
  reason: string;
  onNavigate: (p: BrowserPage) => void;
}) {
  const [doc, setDoc] = React.useState<{ title: string; content: string } | { error: string } | null>(null);
  React.useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/v1/fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        const j = (await res.json()) as { title?: string; content?: string; error?: string };
        if (!alive) return;
        setDoc(res.ok ? { title: j.title ?? "", content: j.content ?? "" } : { error: j.error ?? "Could not read it." });
      } catch {
        if (alive) setDoc({ error: "Could not read it." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  return (
    <div className="h-full min-h-[300px] overflow-auto bg-background">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-2/50 px-3 py-1.5 text-2xs text-muted-foreground">
        <BookOpen className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{reason} Showing a reader view.</span>
        <a href={url} target="_blank" rel="noreferrer" className="shrink-0 text-action hover:underline">
          Open the real page in a tab
        </a>
      </div>
      {!doc ? (
        <div className="grid h-40 place-items-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-label="Loading" />
        </div>
      ) : "error" in doc ? (
        <p className="p-6 text-sm text-muted-foreground">{doc.error}</p>
      ) : (
        <article className="mx-auto max-w-3xl px-5 py-6" onClick={linkHandler(url, onNavigate)}>
          {doc.title && <h1 className="mb-4 text-xl font-semibold">{doc.title}</h1>}
          <Markdown>{doc.content || "_This page has no readable text._"}</Markdown>
        </article>
      )}
    </div>
  );
}

function SearchPage({ query, onNavigate }: { query: string; onNavigate: (p: BrowserPage) => void }) {
  const provider = useSettingsStore((s) => s.searchProvider);
  const searchKey = useKeysStore((s) => s.searchKey);
  const [result, setResult] = React.useState<{ sources: WebSource[]; error?: string } | null>(null);
  React.useEffect(() => {
    if (!query) return;
    let alive = true;
    setResult(null);
    void (async () => {
      try {
        const res = await fetch("/api/v1/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(searchKey ? { "x-search-key": searchKey } : {}),
          },
          body: JSON.stringify({ query, count: 10, provider }),
        });
        const j = (await res.json()) as { sources?: WebSource[]; error?: string };
        if (alive) setResult({ sources: Array.isArray(j.sources) ? j.sources : [], error: j.error });
      } catch {
        if (alive) setResult({ sources: [], error: "The search did not complete." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [query, provider, searchKey]);

  // Atlas's own search came back empty. The keyless default backend is a
  // server-side scrape that search engines increasingly refuse, so "nothing"
  // usually means "refused", not "no such pages". Every engine also refuses a
  // server-side read, but Bing's results page allows embedding, and framed it
  // is the user's own browser asking — real results, no scrape.
  if (query && result && result.sources.length === 0) {
    return (
      <div className="flex h-full min-h-[300px] flex-col">
        <p className="border-b border-border bg-surface-2/50 px-3 py-1.5 text-2xs text-muted-foreground">
          {result.error ?? "Atlas’s search found nothing for this."} Showing Bing’s results; a search
          key in Settings gives Atlas its own.
        </p>
        <div className="min-h-0 flex-1">
          <WebPage url={fallbackSearchUrl(query)} onNavigate={onNavigate} onTitle={noop} onRedirect={noop} />
        </div>
      </div>
    );
  }

  if (!query) {
    return (
      <Notice icon={Globe} title="Atlas browser">
        Type a web address, a page on your own machine such as localhost:5173, or anything to search for.
        Sites that refuse to be embedded open as a readable page, with the real one a click away.
      </Notice>
    );
  }

  return (
    <div className="h-full min-h-[300px] overflow-auto bg-background">
      <div className="mx-auto max-w-3xl px-5 py-5">
        <p className="mb-4 text-xs text-muted-foreground">
          Results for <span className="font-medium text-foreground">{query}</span>
        </p>
        {!result ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Searching" />
        ) : result.sources.length === 0 ? null : (
          <ol className="space-y-4">
            {result.sources.map((s) => (
              <li key={s.url}>
                <button
                  onClick={() => onNavigate({ kind: "web", url: s.url })}
                  className="text-left text-sm font-medium text-action hover:underline"
                >
                  {s.title || s.url}
                </button>
                <p className="truncate font-mono text-2xs text-muted-foreground">{s.url}</p>
                {s.snippet && <p className="mt-0.5 text-xs text-muted-foreground">{s.snippet}</p>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function noop() {}

function OpenTabLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="mt-2 inline-flex items-center gap-1 text-action hover:underline"
    >
      Open in a new tab <ExternalLink className="size-3" />
    </a>
  );
}

function Notice({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid h-full min-h-[300px] place-items-center bg-background p-6">
      <div className="flex max-w-sm flex-col items-center text-center text-xs text-muted-foreground">
        <Icon className="mb-2 size-5" />
        <p className="mb-1 text-sm font-medium text-foreground">{title}</p>
        {children}
      </div>
    </div>
  );
}

function ChromeBtn({
  children,
  title,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:pointer-events-none disabled:opacity-40 sm:size-8"
    >
      {children}
    </button>
  );
}
