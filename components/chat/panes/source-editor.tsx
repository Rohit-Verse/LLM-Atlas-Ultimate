"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { anchorSelection, selectionEditPrompt } from "@/lib/chat/artifact-select";

/**
 * Change a file by hand, or select a part of it and ask Atlas to.
 *
 * A plain text box on purpose. A code editor is a large download for a pane
 * most people open to look, and the two things this needs, typing and a
 * selection with exact places, are what a text box has.
 *
 * What is typed is kept by whoever opened this, so looking at another file
 * does not lose it.
 */
export function SourceEditor({
  path,
  text,
  onText,
  before,
  changed,
  onSave,
  onClose,
  onAsk,
}: {
  path: string;
  text: string;
  onText: (text: string) => void;
  /** What it was when this was opened. */
  before: string;
  /** Atlas has written the file since. */
  changed: boolean;
  onSave: () => void;
  onClose: () => void;
  onAsk: (prompt: string) => void;
}) {
  const [picked, setPicked] = React.useState<{ from: number; to: number } | null>(null);
  const [wish, setWish] = React.useState("");
  const box = React.useRef<HTMLTextAreaElement>(null);
  const dirty = text !== before;

  const look = () => {
    const el = box.current;
    if (!el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    setPicked(to > from && text.slice(from, to).trim() ? { from, to } : null);
  };
  const place = picked ? anchorSelection(text, picked.from, picked.to) : null;
  const ask = () => {
    if (!place?.ok || !wish.trim()) return;
    onAsk(selectionEditPrompt(path, place.snippet, wish.trim()));
    setWish("");
    setPicked(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-code">
      <textarea
        ref={box}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onSelect={look}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (dirty) onSave();
          } else if (e.key === "Escape" && !dirty) {
            e.stopPropagation();
            onClose();
          }
        }}
        autoFocus
        spellCheck={false}
        aria-label={`Source of ${path}`}
        className="min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-xs leading-relaxed outline-none"
      />
      <div className="shrink-0 border-t border-border bg-background p-2">
        {picked && !dirty && (
          <div className="mb-2">
            {place?.ok ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  ask();
                }}
              >
                <input
                  value={wish}
                  onChange={(e) => setWish(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.stopPropagation();
                    setPicked(null);
                  }}
                  placeholder="What should Atlas change here?"
                  aria-label="What to change in the selected part"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-border-strong"
                />
                <Button type="submit" size="sm" disabled={!wish.trim()}>
                  Ask Atlas
                </Button>
              </form>
            ) : (
              <p className="px-1 text-sm text-muted-foreground">This is in the file {place?.occurrences ?? 0} times. Select a little more around it, so Atlas knows which one you mean.</p>
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate px-1 text-sm text-muted-foreground">
            {changed ? "Atlas changed this file meanwhile. Saving puts yours in its place." : dirty ? "Not saved yet" : "Type here, or select a part and ask for a change."}
          </p>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {dirty ? "Discard" : "Close"}
          </Button>
          <Button variant="primary" size="sm" disabled={!dirty} onClick={onSave}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
