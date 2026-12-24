"use client";

/**
 * A page, whatever kind it is: one of the project being made, one of the web,
 * or what a search found. No bar of its own: see `atlas-browser.tsx`, and the
 * Preview pane in Chat.
 *
 * It does what a hosted web app can honestly do. A page of the project runs in
 * the sandbox, and a link to another one is followed here, because the frame
 * cannot. A page of the web is framed when its headers allow that. Most large
 * sites do not: they are read through the server instead (the guarded route
 * `web_fetch` uses), with the real one a click away. A page on the person's own
 * machine is framed directly, since the server may not reach it and their
 * browser can.
 */

import * as React from "react";
import { BookOpen, ExternalLink, FileCode2, Globe, Server } from "lucide-react";
import { SCREEN_WIDTH } from "@/components/browser/size-menu";
import type { PageView } from "@/components/browser/use-pages";
import { useArtifactDoc, type ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { Markdown } from "@/components/markdown";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import type { RunningServer } from "@/lib/browser/agent";
import { SILENT_MS } from "@/lib/browser/bridge/protocol";
import { bridgeScript, watchScript } from "@/lib/browser/bridge/script";
import { atServer, fallbackSearchUrl, isLocalUrl, resolveProjectLink, unwrapTrackingLink, type BrowserPage } from "@/lib/browser/address";
import { attachArtifactBridge, attachArtifactErrorListener, savedLocalStorage, sayArtifactError } from "@/lib/chat/artifact-bridge";
import { attachArtifactNavListener, navClientScript, sendFrameHash } from "@/lib/chat/artifact-nav";
import { ARTIFACT_ALLOW, ARTIFACT_SANDBOX } from "@/lib/chat/artifact-sandbox";
import { isShown } from "@/lib/chat/file-kinds";
import { placed } from "@/lib/chat/page-place";
import { useGeneration } from "@/lib/hooks/use-generation";
import { searchFromHere } from "@/lib/research/client";
import type { WebAnswer } from "@/lib/research/search";
import { useSettingsStore } from "@/lib/store/settings-store";
import { cn } from "@/lib/utils";

/**
 * Pages of the open web are their own origin, so they get what a browser tab
 * gives them. This is NOT the sandbox for what a model wrote: none of that ever
 * runs here, only the site the person asked for, and a page of another origin
 * cannot reach Atlas whatever its flags. Atlas's own origin is refused before
 * it gets here, since `allow-scripts` with `allow-same-origin` on a document of
 * the same origin would be no sandbox at all.
 */
const WEB_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";

export interface PagesProps {
  view: PageView;
  /** The project whose pages these are. Null where only the web is looked at. */
  project: ArtifactProject | null;
  origin: string;
  /** Servers that run in the project, which only it can reach. */
  servers?: readonly RunningServer[];
  /** Start the one that is missing. Absent when nothing can be started. */
  onStart?: () => void;
  /** Scripts for the head of a project's page: storage, errors, print. */
  head: string;
  /** What went wrong while the page was put together. */
  onBuild?: (r: { errors: string[]; warnings: string[] }) => void;
  /** What went wrong while it ran. */
  onRuntimeErrors?: (errors: string[]) => void;
  /** The page is all there is in the window, so the keys are its from the start. */
  alone?: boolean;
}

const NO_SERVERS: readonly RunningServer[] = [];

/** The place a page of this width gets here: as it is, or drawn smaller when the pane is narrower. */
function useFitted(width: number | null) {
  const box = React.useRef<HTMLDivElement>(null);
  const [room, setRoom] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = box.current;
    if (!el || !width) return;
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  if (!width) return { box, outer: undefined, inner: undefined };
  const scale = room.w ? Math.min(1, (room.w - 24) / width) : 1;
  const h = Math.max(room.h - 24, 120);
  return {
    box,
    outer: { width: width * scale, height: h },
    inner: { width, height: h / scale, transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: "0 0" },
  };
}

export function Pages({ view, project, servers = NO_SERVERS, onStart, origin, head, onBuild, onRuntimeErrors, alone }: PagesProps) {
  const { page, size } = view;
  const { box, outer, inner } = useFitted(size === "full" ? null : SCREEN_WIDTH[size]);
  const ports = React.useMemo(() => servers.map((s) => s.port), [servers]);
  const go = (to: BrowserPage) => view.go(atServer(to, ports));
  return (
    <div ref={box} className={cn("relative h-full min-h-0", size !== "full" && "grid place-content-center overflow-hidden bg-code")}>
      <div style={outer} className={cn("h-full", size !== "full" && "overflow-hidden rounded-xl border border-border-strong")}>
        <div style={inner} className="h-full">
        {page.kind === "project" && project ? (
          <ProjectPage key={`${page.path}:${view.loads}`} project={project} page={page} view={view} origin={origin} head={head} onBuild={onBuild} onRuntimeErrors={onRuntimeErrors} alone={alone} />
        ) : page.kind === "server" ? (
          <ServerPage key={`${page.port}:${view.loads}`} page={page} server={servers.find((s) => s.port === page.port)} view={view} onStart={onStart} />
        ) : page.kind === "search" && !page.query && (project || servers.length > 0) ? (
          <NewTab project={project} servers={servers} onGo={go} />
        ) : page.kind === "web" ? (
          <WebPage key={`${page.url}:${view.loads}`} url={page.url} onGo={go} onTitle={view.setTitle} onRedirect={(url) => view.replace({ kind: "web", url })} />
        ) : (
          <SearchPage key={`${page.kind === "search" ? page.query : ""}:${view.loads}`} query={page.kind === "search" ? page.query : ""} onGo={go} />
        )}
        </div>
      </div>
    </div>
  );
}

function ProjectPage({
  project,
  page,
  view,
  origin,
  head,
  onBuild,
  onRuntimeErrors,
  alone,
}: {
  project: ArtifactProject;
  page: Extract<BrowserPage, { kind: "project" }>;
  view: PageView;
  origin: string;
  head: string;
  onBuild?: PagesProps["onBuild"];
  onRuntimeErrors?: PagesProps["onRuntimeErrors"];
  alone?: boolean;
}) {
  // The last two after Atlas's own scripts, whose listeners are not the page's.
  const fullHead = head + navClientScript() + watchScript() + bridgeScript({ host: origin });
  const { frameDoc, errors, warnings, missing } = useArtifactDoc({
    project,
    page: page.path,
    origin,
    head: fullHead,
    early: project.artifactId ? () => savedLocalStorage(project.artifactId!) : undefined,
  });

  // The listeners are bound once per document, and read the present through this.
  const now = React.useRef({ page, project, view, onBuild, onRuntimeErrors });
  now.current = { page, project, view, onBuild, onRuntimeErrors };

  React.useEffect(() => {
    now.current.onBuild?.({ errors, warnings });
  }, [errors, warnings]);

  // Every build has a frame of its own: to send one on adds a step to the way back, and that would lead to what the page was.
  const build = useGeneration(frameDoc);
  const [frame, setFrame] = React.useState<HTMLIFrameElement | null>(null);
  const { frame: known } = view;
  const bindFrame = React.useCallback(
    (el: HTMLIFrameElement | null) => {
      known.current = el;
      setFrame(el);
    },
    [known],
  );

  React.useEffect(() => {
    if (!frame || !project.artifactId) return;
    return attachArtifactBridge(frame, project.artifactId);
  }, [frame, project.artifactId, frameDoc]);

  const { listen } = view;
  React.useEffect(() => {
    if (frame && frameDoc) return listen(frame);
  }, [frame, frameDoc, listen]);

  React.useEffect(() => {
    const found: string[] = [];
    now.current.onRuntimeErrors?.([]);
    if (!frame || !frameDoc) return;
    return attachArtifactErrorListener(frame, (e) => {
      const { page, project } = now.current;
      const text = sayArtifactError(placed(e, frameDoc, project.files, page.path));
      if (found.includes(text)) return;
      found.push(text);
      now.current.onRuntimeErrors?.([...found]);
    });
  }, [frame, frameDoc]);

  React.useEffect(() => {
    if (!frame) return;
    return attachArtifactNavListener(frame, (m) => {
      const { page, view } = now.current;
      if (m.kind === "open") {
        const next = resolveProjectLink(page.path, m.href);
        if (next) view.go(next);
        return;
      }
      if (m.title) view.setTitle(m.title);
      if (m.initial) {
        // A page just built starts at its top. This is where it was.
        if (page.hash && m.hash !== page.hash) sendFrameHash(frame, page.hash);
        return;
      }
      view.moved(m.hash);
    });
  }, [frame]);

  if (missing) {
    const pages = [...project.files.keys()].filter(isShown);
    return (
      <Notice
        icon={FileCode2}
        title={`There is no page called ${page.path}`}
        actions={pages.slice(0, 6).map((p) => (
          <Button key={p} variant="outline" size="sm" onClick={() => view.go({ kind: "project", path: p, hash: "" })}>
            {p}
          </Button>
        ))}
      >
        A link pointed to it. {pages.length > 0 ? "These are here:" : "Ask Atlas to make it."}
      </Notice>
    );
  }

  if (!frameDoc) return <div className="h-full w-full bg-code" />;
  return (
    <iframe
      key={build}
      ref={bindFrame}
      title={project.title}
      srcDoc={frameDoc}
      onLoad={(e) => alone && document.activeElement === document.body && e.currentTarget.focus()}
      // Never with `allow-same-origin`: that would hand what a model wrote the storage of this page. See `ARTIFACT_SANDBOX`.
      sandbox={ARTIFACT_SANDBOX}
      allow={ARTIFACT_ALLOW}
      allowFullScreen
      className="h-full w-full border-0 bg-white"
    />
  );
}

/**
 * A page of a server that runs in the project.
 *
 * /code is cross-origin isolated (WebContainer needs it), and an isolated page
 * may only frame documents that opt in. WebContainer's preview addresses do,
 * given `allow="cross-origin-isolated"`. Not `credentialless`: tried, and the
 * frame stays blank, because the preview is served by a service worker that a
 * credentialless frame does not get. "Open in your browser" is the fallback.
 */
function ServerPage({ page, server, view, onStart }: { page: Extract<BrowserPage, { kind: "server" }>; server?: RunningServer; view: PageView; onStart?: () => void }) {
  const [frame, setFrame] = React.useState<HTMLIFrameElement | null>(null);
  const { listen } = view;
  React.useEffect(() => {
    if (frame) return listen(frame);
  }, [frame, listen]);
  // Where the frame was sent. When the page says it went somewhere itself, it is there already.
  const [sent, setSent] = React.useState({ path: page.path, n: 0 });
  const at = React.useRef(page.path);
  const { wentTo, arriving } = view;
  React.useEffect(() => {
    arriving.current = true;
    if (!frame) return;
    // Its request can be lost on the way, and then nothing ever comes. Twice more, and what the browser shows stays.
    const timers = [SILENT_MS, SILENT_MS * 3].map((ms) => setTimeout(() => arriving.current && (frame.src = `${frame.src}`), ms));
    return () => timers.forEach(clearTimeout);
  }, [sent, arriving, frame]);
  React.useEffect(() => {
    if (page.path === at.current) return;
    at.current = page.path;
    if (wentTo.current !== page.path) setSent((s) => ({ path: page.path, n: s.n + 1 }));
  }, [page.path, wentTo]);

  if (!server) {
    return (
      <Notice
        icon={Server}
        title={`Nothing runs on port ${page.port}`}
        actions={
          onStart && (
            <Button size="sm" onClick={onStart}>
              Start it
            </Button>
          )
        }
      >
        The server was stopped, or it has not started yet.
      </Notice>
    );
  }
  return (
    <iframe
      ref={setFrame}
      key={sent.n}
      src={new URL(sent.path, server.url).toString()}
      title="The project, running"
      className="h-full w-full border-0 bg-white"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
      allow="cross-origin-isolated; fullscreen; clipboard-write"
      allowFullScreen
    />
  );
}

/** What there is to open, before anything is. */
function NewTab({ project, servers, onGo }: { project: ArtifactProject | null; servers: readonly RunningServer[]; onGo: (p: BrowserPage) => void }) {
  const pages = project ? [...project.files.keys()].filter((p) => /\.(html?|svg)$/i.test(p)).slice(0, 12) : [];
  const row = "flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";
  return (
    <div className="h-full overflow-auto bg-background">
      <div className="mx-auto max-w-md px-4 py-10">
        <h2 className="px-2.5 pb-2 text-lg font-semibold">Open a page</h2>
        {servers.map((s) => (
          <button key={s.port} type="button" onClick={() => onGo({ kind: "server", port: s.port, path: "/" })} className={row}>
            <Server aria-hidden />
            <span className="min-w-0 flex-1 truncate">localhost:{s.port}</span>
            <span className="text-xs text-muted-foreground">Running</span>
          </button>
        ))}
        {pages.map((p) => (
          <button key={p} type="button" onClick={() => onGo({ kind: "project", path: p, hash: "" })} className={row}>
            <FileCode2 aria-hidden />
            <span className="min-w-0 flex-1 truncate">{p}</span>
          </button>
        ))}
        <p className="px-2.5 pt-3 text-sm text-muted-foreground">Or type an address above, or something to search for.</p>
      </div>
    </div>
  );
}

type WebState =
  | { phase: "checking" }
  | { phase: "frame"; url: string; local: boolean }
  | { phase: "reader"; url: string; reason: string }
  | { phase: "self" }
  | { phase: "error"; message: string };

function WebPage({ url, onGo, onTitle, onRedirect }: { url: string; onGo: (p: BrowserPage) => void; onTitle: (t: string) => void; onRedirect: (url: string) => void }) {
  const [state, setState] = React.useState<WebState>({ phase: "checking" });
  const cb = React.useRef({ onTitle, onRedirect });
  cb.current = { onTitle, onRedirect };

  React.useEffect(() => {
    let alive = true;
    let sameOrigin = false;
    try {
      sameOrigin = new URL(url).origin === window.location.origin;
    } catch {
      setState({ phase: "error", message: "That is not an address." });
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
        const j = (await res.json()) as { url?: string; frameable?: boolean; title?: string; error?: string };
        if (!alive) return;
        if (!res.ok) {
          setState({ phase: "error", message: j.error ?? "The page could not be reached." });
          return;
        }
        const final = j.url ?? url;
        if (j.title) cb.current.onTitle(j.title);
        if (final !== url) cb.current.onRedirect(final);
        setState(j.frameable ? { phase: "frame", url: final, local: false } : { phase: "reader", url: final, reason: "This site does not let itself be shown inside another page." });
      } catch {
        if (alive) setState({ phase: "error", message: "The page could not be reached." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  if (state.phase === "checking") return <Opening>Opening the page</Opening>;
  if (state.phase === "self") {
    return (
      <Notice icon={Globe} title="That is Atlas itself" actions={<OwnTab url={url} />}>
        Its pages open in a tab of their own.
      </Notice>
    );
  }
  if (state.phase === "error") {
    return (
      <Notice icon={Globe} title="This page did not open" actions={<OwnTab url={url} />}>
        {state.message}
      </Notice>
    );
  }
  if (state.phase === "reader") return <ReaderPage url={state.url} reason={state.reason} onGo={onGo} />;
  return (
    <div className="flex h-full flex-col">
      {state.local && (
        <Above>
          This page is on your own computer. If it stays blank, it does not let itself be shown here. <TabLink url={state.url}>Open it in a tab</TabLink>
        </Above>
      )}
      {/* Without its cookies, or a page as protected as ours may not show it at all. */}
      <iframe {...{ credentialless: "" }} title={url} src={state.url} sandbox={WEB_SANDBOX} allow="fullscreen; clipboard-write" allowFullScreen referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0 bg-white" />
    </div>
  );
}

/** Follow a link of a page that is read here, here. */
function linkHandler(base: string, onGo: (p: BrowserPage) => void) {
  return (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a) return;
    let abs: URL;
    try {
      abs = new URL(a.getAttribute("href") ?? "", base);
    } catch {
      return;
    }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return;
    e.preventDefault();
    onGo({ kind: "web", url: unwrapTrackingLink(abs.toString()) });
  };
}

function ReaderPage({ url, reason, onGo }: { url: string; reason: string; onGo: (p: BrowserPage) => void }) {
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
        setDoc(res.ok ? { title: j.title ?? "", content: j.content ?? "" } : { error: j.error ?? "It could not be read." });
      } catch {
        if (alive) setDoc({ error: "It could not be read." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  return (
    <div className="h-full overflow-auto bg-background">
      <Above icon={<BookOpen aria-hidden />}>
        {reason} This is its text. <TabLink url={url}>Open the real page</TabLink>
      </Above>
      {!doc ? (
        <div className="h-40">
          <Opening>Reading the page</Opening>
        </div>
      ) : "error" in doc ? (
        <p className="p-6 text-sm text-muted-foreground">{doc.error}</p>
      ) : (
        <article className="prose-atlas mx-auto max-w-[46rem] px-5 py-6 text-body" onClick={linkHandler(url, onGo)}>
          {doc.title && <h1 className="mb-4 text-title font-semibold">{doc.title}</h1>}
          <Markdown document>{doc.content || "This page has no text to read."}</Markdown>
        </article>
      )}
    </div>
  );
}

function SearchPage({ query, onGo }: { query: string; onGo: (p: BrowserPage) => void }) {
  const provider = useSettingsStore((s) => s.searchProvider);
  const [result, setResult] = React.useState<WebAnswer | null>(null);
  React.useEffect(() => {
    if (!query) return;
    let alive = true;
    setResult(null);
    void searchFromHere(query, 10).then((r) => alive && setResult(r));
    return () => {
      alive = false;
    };
  }, [query, provider]);

  if (!query) {
    return (
      <Notice icon={Globe} title="Nothing open yet">
        Type an address, a page on your own computer such as localhost:5173, or something to search for.
      </Notice>
    );
  }
  if (!result) return <Opening>Searching</Opening>;

  // Without a key the server's search is often refused, and what stands in for
  // it is not the whole web. Bing lets its results be framed, and then it is the
  // person's own browser that asks: real results, and nothing read behind
  // anyone's back.
  if (!result.sources.length || result.note) {
    return (
      <div className="flex h-full flex-col">
        <Above>{result.error || result.note ? "Atlas’s own search is not answering right now." : "Atlas’s own search found nothing for this."} These are Bing’s results. With a search key in Settings, Atlas has its own.</Above>
        <div className="min-h-0 flex-1">
          <WebPage url={fallbackSearchUrl(query)} onGo={onGo} onTitle={noop} onRedirect={noop} />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto bg-background">
      <ol className="mx-auto max-w-[46rem] space-y-5 px-5 py-5">
        {result.sources.map((s) => (
          <li key={s.url}>
            <button type="button" onClick={() => onGo({ kind: "web", url: s.url })} className="text-left text-body font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:underline">
              {s.title || s.url}
            </button>
            <p className="truncate text-xs text-muted-foreground">{s.url}</p>
            {s.snippet && <p className="mt-1 text-sm text-muted-foreground">{s.snippet}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function noop() {}

/** One line about the page under it. */
function Above({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-1.5 text-xs text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0">
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}

function TabLink({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="whitespace-nowrap font-medium text-foreground hover:underline">
      {children}
    </a>
  );
}

function OwnTab({ url }: { url: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={url} target="_blank" rel="noreferrer">
        Open in a tab <ExternalLink />
      </a>
    </Button>
  );
}

function Opening({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="grid h-full place-items-center bg-background text-sm">
      <span className="atlas-live-text">{children}</span>
    </div>
  );
}

function Notice({ icon, title, children, actions }: { icon: typeof Globe; title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="grid h-full place-items-center overflow-auto bg-background">
      <Empty icon={icon} title={title} actions={actions}>
        {children}
      </Empty>
    </div>
  );
}
