"use client";

/** The way from a chat into Code. */

import * as React from "react";
import { Files, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useGo } from "@/components/workbench/use-go";
import { handOver } from "@/lib/handoff/to-code";

const MOST_NAMED = 5;

export function ToCode({
  open,
  onOpenChange,
  chatId,
  files,
  project,
  busy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chatId: string;
  /** The names of what comes along. */
  files: readonly string[];
  /** The project the chat is in. One is made when there is none. */
  project?: string;
  /** A reply is being written: its files are not all there yet. */
  busy?: boolean;
}) {
  const { startNew } = useGo();
  const [text, setText] = React.useState("");
  const begin = () => {
    const request = text.trim();
    if (!request || busy) return;
    setText("");
    onOpenChange(false);
    startNew("code", request, { handOver: handOver(chatId, request) });
  };
  const more = files.length - MOST_NAMED;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Continue in Code</DialogTitle>
          <DialogDescription>
            Code can run it, test it and keep working on it{project ? ` in ${project}` : ", in a project of its own"}. How it went is written here when it is done.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            begin();
          }}
        >
          <textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              begin();
            }}
            rows={3}
            aria-label="What should be done in Code"
            placeholder={files.length ? "What should be done with it?" : "What should be built?"}
            className="block w-full resize-none rounded-xl border border-border-strong bg-background px-3.5 py-3 text-body placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          <ul className="space-y-1.5 text-sm text-soft" aria-label="What comes along">
            <li className="flex items-start gap-2.5">
              <MessagesSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> What was said here
            </li>
            {files.length > 0 && (
              <li className="flex items-start gap-2.5">
                <Files className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 break-words">
                  {files.slice(0, MOST_NAMED).join(", ")}
                  {more > 0 && ` and ${more} more`}
                </span>
              </li>
            )}
          </ul>
          <div className="flex items-center justify-end gap-3">
            {busy && (
              <p role="status" className="text-sm text-muted-foreground">
                Atlas is finishing its reply
              </p>
            )}
            <Button type="submit" variant="primary" disabled={!text.trim() || busy}>
              Start
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
