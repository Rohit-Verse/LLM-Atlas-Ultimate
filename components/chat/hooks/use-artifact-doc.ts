"use client";

import * as React from "react";
import { docFor, isExecutable, type Artifact, type ArtifactType } from "@/lib/chat/artifact-sandbox";
import { useInlinedRuntime } from "../use-inlined-runtime";

/** One reload per this many ms while the code is still streaming in. */
const STREAM_RELOAD_MS = 400;

/**
 * Shared, so "no problems" is the same array every render. A fresh `[]` each
 * time re-fires every effect that reports problems upward, and a parent that
 * stores them re-renders this hook into a loop.
 */
const NONE: string[] = [];

/**
 * A project as the Atlas browser renders it: every file's code, and each
 * file's artifact type, by path.
 */
export interface ArtifactProject {
  files: ReadonlyMap<string, string>;
  types: ReadonlyMap<string, ArtifactType>;
  /** Language label of the artifact, for a page with no type of its own. */
  lang: string;
  title: string;
  /** The last file is still being written. */
  streaming: boolean;
  /** `window.storage` namespace. Null ⇒ the storage shim is not injected. */
  artifactId: string | null;
}

export interface ArtifactDocState {
  /**
   * What the frame gets. `""` when the page cannot run, and `null` while the
   * runtime is still being read on a private origin — hold the frame back.
   */
  frameDoc: string | null;
  /** The bundle failed: things the model wrote and can correct. */
  errors: string[];
  /** Rendered in spite of these (missing sibling files). */
  warnings: string[];
  /** The page asked for is not a file of this project. */
  missing: boolean;
}

/**
 * Build one page of a project into a sandboxed document.
 *
 * Lifted out of the artifact panel so the panel, its full-screen view and the
 * stand-alone tab all render a page by exactly the same rules — the tab used to
 * call the single-file `docFor`, so a multi-file project that worked in the
 * panel failed to build in its own tab.
 *
 * A finished page goes through the shared bundler; a still-streaming one keeps
 * the cheap synchronous `docFor`, because half-written code is a syntax error by
 * definition and bundling it would replace the live preview with a build
 * failure on every flush. Reloads are throttled while streaming, and the
 * runtime is spliced in after the throttle (it is ~3MB for React).
 */
export function useArtifactDoc({
  project,
  page,
  origin,
  head,
  early,
}: {
  project: ArtifactProject | null;
  /** The project path being shown. */
  page: string;
  origin: string;
  head: string;
  /** Head markup read each time a finished page is built, ahead of `head`: what it has saved. */
  early?: () => Promise<string>;
}): ArtifactDocState {
  const earlyRef = React.useRef(early);
  earlyRef.current = early;
  const code = project?.files.get(page);
  const type: ArtifactType | undefined = project?.types.get(page);
  const missing = !!project && code === undefined;
  const runnable = !!project && !missing && !!type && isExecutable(type);
  const streaming = !!project?.streaming;

  const artifact: Artifact | null = React.useMemo(
    () =>
      runnable && type
        ? {
            type,
            lang: project?.lang ?? "",
            code: code ?? "",
            title: project?.title ?? page,
            complete: !streaming,
          }
        : null,
    [runnable, type, project?.lang, project?.title, code, page, streaming],
  );

  // Content identity of the whole project, so a sibling file changing (a
  // stylesheet the page inlines) rebuilds the page, while a new Map wrapping the
  // same files does not.
  const filesKey = React.useMemo(() => {
    if (!project) return "";
    let h = 0;
    for (const [p, c] of project.files) {
      const s = `${p}\u0000${c}\u0001`;
      for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    }
    return `${project.files.size}:${h}`;
  }, [project]);

  const filesRef = React.useRef(project?.files);
  filesRef.current = project?.files;

  const [built, setBuilt] = React.useState<{
    key: string;
    doc: string;
    errors: string[];
    warnings: string[];
  } | null>(null);
  const buildKey = `${page}|${filesKey}|${origin}|${head.length}`;

  React.useEffect(() => {
    if (!artifact || streaming || !origin) {
      setBuilt(null);
      return;
    }
    const files = filesRef.current;
    if (!files) return;
    let alive = true;
    void (async () => {
      const mod = await import("@/lib/chat/artifact-doc");
      if (!alive) return;
      const map = new Map(files);
      // Babel is ~3MB and imported on demand, so a conversation that only ever
      // renders HTML pages never downloads it.
      const transform = mod.needsTransform(page, artifact.type, map.size)
        ? ((await import("@babel/standalone")).transform as unknown as Parameters<
            typeof mod.buildArtifactDoc
          >[0]["transform"])
        : undefined;
      if (!alive) return;
      const before = (await earlyRef.current?.().catch(() => "")) ?? "";
      if (!alive) return;
      const result = mod.buildArtifactDoc({ files: map, entry: page, artifact, origin, head: before + head, transform });
      if (!alive) return;
      setBuilt({ key: buildKey, doc: result.doc, errors: result.errors, warnings: result.warnings });
    })();
    return () => {
      alive = false;
    };
    // `artifact` is derived from the values in `buildKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildKey, streaming, !!artifact]);

  const current = built && built.key === buildKey ? built : null;
  // `null` = a finished page whose build has not landed yet. The frame keeps
  // what it shows until then, as a browser keeps the old page up while the
  // next one loads, rather than blanking or flashing a half-built document.
  const liveDoc: string | null =
    !origin || !artifact ? "" : current ? current.doc : streaming ? docFor(artifact, origin, head) : null;

  const [doc, setDoc] = React.useState("");
  const lastReload = React.useRef(0);
  React.useEffect(() => {
    if (liveDoc === null) return;
    if (!streaming) {
      lastReload.current = Date.now();
      setDoc(liveDoc);
      return;
    }
    const wait = Math.max(0, STREAM_RELOAD_MS - (Date.now() - lastReload.current));
    const t = setTimeout(() => {
      lastReload.current = Date.now();
      setDoc(liveDoc);
    }, wait);
    return () => clearTimeout(t);
  }, [liveDoc, streaming]);

  const frameDoc = useInlinedRuntime(doc, origin);

  return {
    frameDoc,
    errors: current?.errors.length ? current.errors : NONE,
    warnings: current?.warnings.length ? current.warnings : NONE,
    missing,
  };
}

/** A project of one file: the ordinary single-artifact case. */
export function singleFileProject(
  path: string,
  artifact: Artifact,
  artifactId: string | null,
): ArtifactProject {
  return {
    files: new Map([[path, artifact.code]]),
    types: new Map([[path, artifact.type]]),
    lang: artifact.lang,
    title: artifact.title,
    streaming: artifact.complete === false,
    artifactId,
  };
}
