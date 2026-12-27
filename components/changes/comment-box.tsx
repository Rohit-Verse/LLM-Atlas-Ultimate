"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** What the person says about lines or words they picked. It goes into their message; with nothing written, what was picked goes by itself. */
export function CommentBox({ about, needsWords, onAdd, onCancel, className }: { about: string; /** What was picked says nothing without a word to it. */ needsWords?: boolean; onAdd: (comment: string) => void; onCancel: () => void; className?: string }) {
  const [text, setText] = React.useState("");
  const add = () => (text.trim() || !needsWords) && onAdd(text);
  return (
    <div className={cn("rounded-xl border border-border-strong bg-popover p-2.5 font-sans shadow-float", className)}>
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label={`Comment on ${about}`}
        placeholder="What should change here?"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            add();
          }
        }}
        className="block max-h-40 w-full resize-none bg-transparent px-1 py-0.5 text-sm text-foreground placeholder:text-faint focus:outline-none [field-sizing:content]"
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">{about}</span>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={needsWords && !text.trim()} onClick={add}>
          Add to message
        </Button>
      </div>
    </div>
  );
}
