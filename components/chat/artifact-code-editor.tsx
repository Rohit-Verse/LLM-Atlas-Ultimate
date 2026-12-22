"use client";

import * as React from "react";
import { Check, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { anchorSelection, selectionEditPrompt } from "@/lib/chat/artifact-select";

/**
 * Edit an artifact's source directly, or point at part of it and ask for a change.
 *
 * A plain textarea on purpose: a code editor bundle is a large download for a
 * panel most people open to look, and the two things this needs — typing and a
 * selection with exact offsets — are what a textarea does natively.
 *
 * Saving records a new version, so Diff and Revert cover a hand edit exactly as
 * they cover the model's. Asking about a selection anchors it to a snippet that
 * occurs once in the file (`anchorSelection`) and sends the model a patch
 * request for exactly that text.
 */
export function ArtifactCodeEditor({
  code,
  path,
  onSave,
  onCancel,
  onAsk,
}: {
  code: string;
  path?: string;
  onSave: (code: string) => void;
  onCancel: () => void;
  /** Send a change request about the selected text to the model. */
  onAsk?: (prompt: string) => void;
}) {
  const [draft, setDraft] = React.useState(code);
  const [sel, setSel] = React.useState<{ from: number; to: number } | null>(null);
  const [ask, setAsk] = React.useState("");
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const dirty = draft !== code;

  const readSelection = () => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    setSel(to > from && draft.slice(from, to).trim() ? { from, to } : null);
  };

  const anchor = sel ? anchorSelection(draft, sel.from, sel.to) : null;
  const send = () => {
    if (!onAsk || !anchor?.ok || !ask.trim()) return;
    onAsk(selectionEditPrompt(path, anchor.snippet, ask.trim()));
    setAsk("");
    setSel(null);
  };

  return (
    <div className="flex h-full min-h-[300px] flex-col">
      <textarea
        ref={ref}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onSelect={readSelection}
        onKeyUp={readSelection}
        onMouseUp={readSelection}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (dirty) onSave(draft);
          } else if (e.key === "Escape" && !dirty) onCancel();
        }}
        spellCheck={false}
        aria-label={`Edit ${path ?? "artifact"} source`}
        className="min-h-0 flex-1 resize-none bg-surface-2/30 p-3 font-mono text-xs leading-relaxed text-foreground outline-none"
      />

      {sel && onAsk && (
        <div className="border-t border-border p-2">
          {anchor?.ok ? (
            <div className="flex items-center gap-2">
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") send();
                  if (e.key === "Escape") setSel(null);
                }}
                placeholder="Ask Atlas to change the selected code…"
                aria-label="Change to make to the selection"
                className="h-8 flex-1 rounded-lg border border-border bg-surface-2/50 px-2.5 text-xs outline-none focus:border-action/40"
              />
              <Button size="sm" variant="primary" disabled={!ask.trim()} onClick={send}>
                <Wand2 className="size-3.5" /> Ask
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              That text appears {anchor?.occurrences ?? 0} times in this file. Select a little more
              around it so Atlas knows which one you mean.
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border p-2">
        <span className="text-2xs text-muted-foreground">
          {dirty ? "Unsaved changes · Ctrl+S to save" : "Select code to ask for a change"}
        </span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onCancel}>
          <X className="size-3.5" /> {dirty ? "Discard" : "Close"}
        </Button>
        <Button size="sm" variant="primary" disabled={!dirty} onClick={() => onSave(draft)}>
          <Check className="size-3.5" /> Save as new version
        </Button>
      </div>
    </div>
  );
}
