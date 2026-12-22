"use client";

import * as React from "react";
import { Check, Columns2, FileDiff, FileMinus2, FilePlus2, FileText, Rows2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeDiffEditor } from "@/components/code/editor";
import { useCodeStore } from "@/lib/store/code-store";
import { diffLines, diffStat } from "@/lib/diff";
import { splitHunks } from "@/lib/engine/changeset";
import type { NetChange } from "@/lib/code/engine/review";
import { cn } from "@/lib/utils";

const LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  json: "json", md: "markdown", py: "python", css: "css", html: "html", htm: "html", yml: "yaml", yaml: "yaml",
  go: "go", rs: "rust", java: "java", sh: "shell",
};
const langFor = (p: string) => LANG[p.split(".").pop()?.toLowerCase() ?? ""] ?? "plaintext";

interface Row extends NetChange {
  /** The file as it is now (null: deleted). */
  current: string | null;
  added: number;
  removed: number;
}

/**
 * Review: every file the session changed, against what it was before it was
 * first touched, in Monaco's diff editor. Each hunk can be put back on its
 * own; the hunks are worked out against the file as it is now, so edits made
 * after the agent's (by hand, or by a command) are never undone by accident.
 */
export function ChangesView() {
  const changes = useCodeStore((s) => s.changes);
  const running = useCodeStore((s) => s.running);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [inline, setInline] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [reveal, setReveal] = React.useState<{ line: number; nonce: number } | null>(null);

  React.useEffect(() => {
    let live = true;
    void (async () => {
      const st = useCodeStore.getState();
      const nets = st.reviewFiles();
      const out: Row[] = [];
      for (const n of nets) {
        const current = await st.readCurrent(n.path);
        if (current === n.before) continue; // back where it started
        const { added, removed } = diffStat(diffLines(n.before ?? "", current ?? ""));
        out.push({ ...n, current, added, removed });
      }
      if (!live) return;
      setRows(out);
      setSelected((s) => (s && out.some((r) => r.path === s) ? s : (out[0]?.path ?? null)));
    })();
    return () => {
      live = false;
    };
  }, [changes]);

  const row = rows.find((r) => r.path === selected) ?? null;
  const hunks = React.useMemo(
    () => (row ? splitHunks(row.path, row.before ?? "", row.current ?? "") : []),
    [row],
  );

  const act = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  if (rows.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-code px-6 text-center">
        <FileDiff className="size-6 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">No changes to review. Edits from the agent and from you appear here.</p>
      </div>
    );
  }

  const disabled = busy || running;

  return (
    <div className="flex h-full min-h-0 bg-code">
      <aside className="flex w-60 shrink-0 flex-col border-r border-border">
        <div className="flex items-center gap-1 border-b border-border px-3 py-2">
          <p className="flex-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {rows.length} file{rows.length === 1 ? "" : "s"} changed
          </p>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto py-1">
          {rows.map((r) => {
            const Icon = r.before === null ? FilePlus2 : r.current === null ? FileMinus2 : FileText;
            return (
              <li key={r.path}>
                <button
                  onClick={() => setSelected(r.path)}
                  className={cn(
                    "flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs",
                    r.path === selected ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:bg-surface-2/50",
                  )}
                >
                  <Icon className={cn("size-3.5 shrink-0", r.before === null ? "text-success" : r.current === null ? "text-danger" : "text-action")} />
                  <span className="min-w-0 flex-1 truncate font-mono" title={r.path}>
                    {r.path}
                  </span>
                  <span className="shrink-0 text-2xs tabular-nums">
                    <span className="text-success">+{r.added}</span> <span className="text-danger">-{r.removed}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-1.5 border-t border-border p-2">
          <Button size="sm" variant="secondary" className="flex-1" disabled={disabled} onClick={() => act(() => useCodeStore.getState().acceptChanges())}>
            <Check className="size-3.5" /> Accept all
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            title="Put every file back as it was"
            onClick={() =>
              act(async () => {
                for (const r of rows) await useCodeStore.getState().revertFile(r.path);
              })
            }
          >
            <Undo2 className="size-3.5" /> Revert all
          </Button>
        </div>
      </aside>

      {row && (
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-xs">
            <span className="min-w-0 flex-1 truncate font-mono">{row.path}</span>
            <button
              onClick={() => setInline((v) => !v)}
              title={inline ? "Side by side" : "Inline"}
              aria-label={inline ? "Show side by side" : "Show inline"}
              className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              {inline ? <Columns2 className="size-3.5" /> : <Rows2 className="size-3.5" />}
            </button>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => act(() => useCodeStore.getState().acceptChanges([row.path]))}>
              <Check className="size-3.5" /> Accept file
            </Button>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => act(() => useCodeStore.getState().revertFile(row.path))}>
              <Undo2 className="size-3.5" /> Revert file
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <CodeDiffEditor
              path={row.path}
              original={row.before ?? ""}
              modified={row.current ?? ""}
              language={langFor(row.path)}
              inline={inline}
              revealLine={reveal}
            />
          </div>
          {hunks.length > 0 && (
            <ol className="max-h-40 shrink-0 overflow-y-auto border-t border-border py-1 text-xs">
              {hunks.map((h, i) => {
                const lines = diffLines(h.before, h.after);
                // The first line this hunk changes, not its leading context.
                const firstNew =
                  lines.find((l) => l.type === "add" && l.text.trim())?.text ??
                  lines.find((l) => l.type === "del" && l.text.trim())?.text ??
                  "";
                const { added, removed } = diffStat(lines);
                return (
                  <li key={`${row.path}:${h.startBefore}:${i}`} className="flex items-center gap-2 px-3 py-1 hover:bg-surface-2/50">
                    <button
                      onClick={() => setReveal({ line: h.startBefore + 1, nonce: Date.now() })}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      title="Show this change"
                    >
                      <span className="shrink-0 font-mono text-2xs text-muted-foreground">L{h.startBefore + 1}</span>
                      <span className="shrink-0 text-2xs tabular-nums">
                        <span className="text-success">+{added}</span> <span className="text-danger">-{removed}</span>
                      </span>
                      <code className="min-w-0 truncate text-muted-foreground">{firstNew.trim()}</code>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => act(() => useCodeStore.getState().revertHunks(row.path, [i]))}
                    >
                      <Undo2 className="size-3" /> Revert
                    </Button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
