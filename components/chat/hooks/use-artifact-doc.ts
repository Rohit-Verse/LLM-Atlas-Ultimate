"use client";

import * as React from "react";
import { isExecutable, type ArtifactType } from "@/lib/chat/artifact-sandbox";
import { useInlinedRuntime } from "../use-inlined-runtime";

/**
 * Shared, so "no problems" is the same array every render. A fresh `[]` each
 * time re-fires every effect that reports problems upward, and a parent that
 * stores them re-renders this hook into a loop.
 */
const NONE: string[] = [];

/** A project as its pages are put together from it: what each file holds and what it is, by path. */
export interface ArtifactProject {
  files: ReadonlyMap<string, string>;
  types: ReadonlyMap<string, ArtifactType>;
  /** Language of the page, for one with no type of its own. */
  lang: string;
  title: string;
  /** Under which name what a page saves is kept. Null keeps nothing. */
  artifactId: string | null;
}

export interface ArtifactDocState {
  /**
   * What the frame gets. `""` when the page cannot run, and `null` while the
   * runtime is still being read on a private origin: hold the frame back.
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
 * The preview in Chat, the one in Code and the tab of its own all build a page
 * by exactly these rules. A page that is still being written is not built at
 * all: half of one is a syntax error, and its source says more.
 */
export function useArtifactDoc({
  project,
  page,
  origin,
  head,
  early,
}: {
  project: ArtifactProject;
  /** The project path being shown. */
  page: string;
  /** Empty until it is known. */
  origin: string;
  head: string;
  /** Head markup read each time a page is built, ahead of `head`: what it has saved. */
  early?: () => Promise<string>;
}): ArtifactDocState {
  const now = React.useRef({ project, early });
  now.current = { project, early };
  const code = project.files.get(page);
  const type = project.types.get(page);
  const missing = code === undefined;
  const runs = !missing && !!type && isExecutable(type);

  // Content identity of the whole project, so a sibling file changing (a
  // stylesheet the page inlines) rebuilds the page, while a new Map wrapping
  // the same files does not.
  const content = React.useMemo(() => {
    let h = 0;
    for (const [p, c] of project.files) {
      const s = `${p}\u0000${c}\u0001`;
      for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    }
    return `${project.files.size}:${h}`;
  }, [project.files]);
  const key = `${page}|${type}|${content}|${origin}|${head.length}`;

  const [built, setBuilt] = React.useState<{ key: string; doc: string; errors: string[]; warnings: string[] } | null>(null);
  React.useEffect(() => {
    if (!runs || !origin) return;
    let alive = true;
    void (async () => {
      const { project, early } = now.current;
      const mod = await import("@/lib/chat/artifact-doc");
      if (!alive) return;
      const files = new Map(project.files);
      const transform = mod.needsTransform(page, type, files)
        ? ((await import("@babel/standalone")).transform as unknown as Parameters<typeof mod.buildArtifactDoc>[0]["transform"])
        : undefined;
      const before = (await early?.().catch(() => "")) ?? "";
      if (!alive) return;
      const { doc, errors, warnings } = mod.buildArtifactDoc({ files, entry: page, artifact: { type, code: files.get(page) ?? "" }, origin, head: before + head, transform });
      setBuilt({ key, doc, errors, warnings });
    })();
    return () => {
      alive = false;
    };
    // Everything it reads is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, runs]);

  // The frame keeps what it shows until the next build has landed, as a
  // browser keeps the old page up while the next one loads.
  const current = built?.key === key ? built : null;
  const [doc, setDoc] = React.useState("");
  React.useEffect(() => {
    if (!runs) setDoc("");
    else if (current) setDoc(current.doc);
  }, [runs, current]);

  return {
    frameDoc: useInlinedRuntime(doc, origin),
    errors: current?.errors.length ? current.errors : NONE,
    warnings: current?.warnings.length ? current.warnings : NONE,
    missing,
  };
}
