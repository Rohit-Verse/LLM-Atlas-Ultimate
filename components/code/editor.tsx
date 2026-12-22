"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { tokenHex } from "@/components/code/token-color";

const loading = () => (
  <div className="flex h-full items-center justify-center bg-code text-xs text-muted-foreground">Loading editor…</div>
);

const Monaco = dynamic(() => import("@monaco-editor/react").then((m) => m.default), { ssr: false, loading });
const MonacoDiff = dynamic(() => import("@monaco-editor/react").then((m) => m.DiffEditor), { ssr: false, loading });

type MonacoApi = typeof import("monaco-editor");
type Editor = import("monaco-editor").editor.IStandaloneCodeEditor;
type DiffEditor = import("monaco-editor").editor.IStandaloneDiffEditor;

const hex = (name: string) => tokenHex(name, false);

/**
 * The editor theme, built from the live design tokens rather than a hand-kept
 * copy of them. Syntax maps onto the same elevation bands as the highlight.js
 * rules in globals.css, so a snippet in chat and the same code here match.
 */
function buildTheme(dark: boolean) {
  return {
    base: (dark ? "vs-dark" : "vs") as "vs-dark" | "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: hex("--muted-foreground"), fontStyle: "italic" },
      { token: "keyword", foreground: hex("--accent") },
      { token: "string", foreground: hex("--elev-2") },
      { token: "number", foreground: hex("--elev-3") },
      { token: "type", foreground: hex("--elev-0") },
      { token: "function", foreground: hex("--action") },
    ],
    colors: {
      "editor.background": `#${hex("--code")}`,
      "editor.foreground": `#${hex("--foreground")}`,
      "editorLineNumber.foreground": `#${hex("--border-strong")}`,
      "editorLineNumber.activeForeground": `#${hex("--muted-foreground")}`,
      "editor.selectionBackground": `#${hex("--action")}2e`,
      "editor.lineHighlightBackground": `#${hex("--surface-2")}`,
      "editorCursor.foreground": `#${hex("--action")}`,
      "editorIndentGuide.background1": `#${hex("--border")}`,
      "editorGutter.background": `#${hex("--code")}`,
      "editorWidget.background": `#${hex("--popover")}`,
      "editorWidget.border": `#${hex("--border-strong")}`,
      "scrollbarSlider.background": `#${hex("--border-strong")}80`,
      "diffEditor.insertedTextBackground": `#${hex("--success")}22`,
      "diffEditor.removedTextBackground": `#${hex("--danger")}22`,
      "diffEditor.insertedLineBackground": `#${hex("--success")}14`,
      "diffEditor.removedLineBackground": `#${hex("--danger")}14`,
    },
  };
}

/** How long to wait for Monaco's scripts before offering the plain editor. */
export const MONACO_LOAD_TIMEOUT_MS = 15_000;

/**
 * Whether Monaco can load. Its scripts come from a CDN; when that host is
 * blocked (corporate proxy, privacy blocker, offline) the loader rejects, or
 * never settles, and the editor sat on "Loading editor…" for good. This
 * resolves to "failed" instead, so files stay editable.
 */
function useMonacoAvailable(): "loading" | "ready" | "failed" {
  const [state, setState] = React.useState<"loading" | "ready" | "failed">("loading");
  React.useEffect(() => {
    let live = true;
    // @monaco-editor/loader rejects an internal promise of its own when the
    // script fails, which no caller can catch. Swallow exactly that one (an
    // Event whose target is Monaco's loader script) and nothing else.
    const onRejection = (e: PromiseRejectionEvent) => {
      const target = (e.reason as Event | undefined)?.target as HTMLScriptElement | null | undefined;
      if (target?.tagName === "SCRIPT" && /monaco-editor/.test(target.src)) e.preventDefault();
    };
    window.addEventListener("unhandledrejection", onRejection);
    const timer = setTimeout(
      () => live && setState((s) => (s === "loading" ? "failed" : s)),
      MONACO_LOAD_TIMEOUT_MS,
    );
    import("@monaco-editor/react")
      .then((m) => m.loader.init())
      .then(
        () => live && setState("ready"),
        () => live && setState("failed"),
      );
    return () => {
      live = false;
      window.removeEventListener("unhandledrejection", onRejection);
      clearTimeout(timer);
    };
  }, []);
  return state;
}

/** Plain-text editor used when Monaco cannot load. */
function FallbackEditor({ value, onChange, path }: { value: string; onChange?: (v: string) => void; path: string }) {
  return (
    <div className="flex h-full flex-col bg-code">
      <p className="border-b border-border px-3 py-1 text-2xs text-muted-foreground">
        The code editor could not load (its scripts are blocked or offline), so this is a plain text editor.
      </p>
      <textarea
        aria-label={`Edit ${path}`}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-[13px] leading-5 text-foreground outline-none"
      />
    </div>
  );
}

/** Keep a Monaco instance's theme in step with the app's light/dark choice. */
function useAtlasTheme() {
  const { resolvedTheme } = useTheme();
  const monacoRef = React.useRef<MonacoApi | null>(null);
  const name = resolvedTheme === "light" ? "atlas-light" : "atlas-dark";
  // Only the active theme's tokens are computable, so the theme is rebuilt
  // on every toggle rather than defined twice up front.
  // A frame later: the tokens change with the class on <html>, which the
  // theme switch sets after this render, so reading them now gets the old ones.
  React.useEffect(() => {
    const id = requestAnimationFrame(() => {
      const monaco = monacoRef.current;
      if (!monaco) return;
      monaco.editor.defineTheme(name, buildTheme(resolvedTheme !== "light"));
      monaco.editor.setTheme(name);
    });
    return () => cancelAnimationFrame(id);
  }, [name, resolvedTheme]);
  const beforeMount = (monaco: MonacoApi) => {
    monacoRef.current = monaco;
    monaco.editor.defineTheme(name, buildTheme(resolvedTheme !== "light"));
  };
  return { name, beforeMount };
}

const OPTIONS = {
  fontSize: 13,
  fontFamily: "var(--font-mono), 'JetBrains Mono', monospace",
  fontLigatures: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  renderLineHighlight: "all" as const,
  padding: { top: 14, bottom: 14 },
  lineNumbersMinChars: 3,
  glyphMargin: false,
  folding: false,
  scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
  overviewRulerLanes: 0,
  automaticLayout: true,
};

export function CodeEditor({
  path,
  value,
  language,
  onChange,
  reveal,
}: {
  path: string;
  value: string;
  language: string;
  onChange?: (v: string) => void;
  /** Scroll to and select this line; a new `nonce` repeats it. */
  reveal?: { line: number; nonce: number } | null;
}) {
  const theme = useAtlasTheme();
  const available = useMonacoAvailable();
  const editorRef = React.useRef<Editor | null>(null);
  const pendingReveal = React.useRef(reveal);
  pendingReveal.current = reveal;

  const doReveal = React.useCallback((r: { line: number } | null | undefined) => {
    const ed = editorRef.current;
    if (!ed || !r) return;
    ed.revealLineInCenter(r.line);
    ed.setPosition({ lineNumber: r.line, column: 1 });
    ed.setSelection({ startLineNumber: r.line, startColumn: 1, endLineNumber: r.line, endColumn: 10_000 });
    ed.focus();
  }, []);

  React.useEffect(() => {
    doReveal(reveal);
  }, [reveal?.nonce, path, doReveal]); // eslint-disable-line react-hooks/exhaustive-deps

  if (available === "failed") return <FallbackEditor value={value} onChange={onChange} path={path} />;
  if (available === "loading") return loading();
  return (
    <Monaco
      path={path}
      value={value}
      language={language}
      theme={theme.name}
      onChange={(v) => onChange?.(v ?? "")}
      beforeMount={theme.beforeMount}
      onMount={(ed) => {
        editorRef.current = ed;
        doReveal(pendingReveal.current);
      }}
      options={{ ...OPTIONS, cursorBlinking: "smooth" }}
    />
  );
}

/**
 * Before and after, side by side (or inline when narrow). Read-only: changes
 * are kept or put back through the hunk list beside it.
 */
export function CodeDiffEditor({
  original,
  modified,
  language,
  path,
  inline,
  revealLine,
}: {
  original: string;
  modified: string;
  language: string;
  path: string;
  inline?: boolean;
  revealLine?: { line: number; nonce: number } | null;
}) {
  const theme = useAtlasTheme();
  const ref = React.useRef<DiffEditor | null>(null);
  React.useEffect(() => {
    const ed = ref.current?.getModifiedEditor();
    if (ed && revealLine) ed.revealLineInCenter(Math.max(1, revealLine.line));
  }, [revealLine?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <MonacoDiff
      original={original}
      modified={modified}
      language={language}
      originalModelPath={`diff-before://${path}`}
      modifiedModelPath={`diff-after://${path}`}
      // Without these the wrapper disposes the models before the widget lets
      // go of them, and unmounting the view throws ("TextModel got disposed
      // before DiffEditorWidget model got reset"). The models are keyed by
      // path, so keeping them reuses one pair per file.
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      theme={theme.name}
      beforeMount={theme.beforeMount}
      onMount={(ed) => {
        ref.current = ed;
      }}
      options={{
        ...OPTIONS,
        readOnly: true,
        originalEditable: false,
        renderSideBySide: !inline,
        renderOverviewRuler: false,
        enableSplitViewResizing: true,
      }}
    />
  );
}
