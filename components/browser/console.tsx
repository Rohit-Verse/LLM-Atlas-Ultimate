"use client";

import * as React from "react";
import { Ban, MessageSquarePlus, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import type { LogLine } from "@/lib/browser/bridge/protocol";
import { cn } from "@/lib/utils";

const TONE: Record<LogLine["kind"], string> = { log: "", info: "", warn: "text-warning", error: "text-danger", net: "text-muted-foreground", ask: "text-muted-foreground" };
const SAID: Partial<Record<LogLine["kind"], string>> = { warn: "Warning", error: "Error", net: "Request" };

/** Under the page: above it, it would push away what the pointer is on its way to. */
export function PickHint() {
  return (
    <p role="status" className="order-last shrink-0 border-t border-border bg-surface px-3 py-1.5 text-xs text-muted-foreground">
      Click what you mean in the page. It goes into your message. Esc stops.
    </p>
  );
}

/** What a page logged and asked the network for, under the page. */
export function PageConsole({ logs, onClear, onClose, onAdd }: { logs: readonly LogLine[]; onClear: () => void; onClose: () => void; /** Put it into the message. */ onAdd?: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  // At its end, until the person scrolls away from it.
  const away = React.useRef(false);
  React.useEffect(() => {
    if (box.current && !away.current) box.current.scrollTop = box.current.scrollHeight;
  }, [logs]);
  return (
    <section aria-label="Console" className="flex h-2/5 min-h-32 shrink-0 flex-col border-t border-border bg-background">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border pl-3 pr-1.5">
        <h3 className="flex-1 text-sm font-medium">Console</h3>
        {onAdd && (
          <IconButton label="Add to your message" side="top" disabled={!logs.length} onClick={onAdd}>
            <MessageSquarePlus />
          </IconButton>
        )}
        <IconButton label="Clear" side="top" disabled={!logs.length} onClick={onClear}>
          <Ban />
        </IconButton>
        <IconButton label="Close the console" side="top" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <div
        ref={box}
        tabIndex={0}
        aria-label="What the page logged"
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          away.current = scrollHeight - scrollTop - clientHeight > 40;
        }}
        className="min-h-0 flex-1 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
      >
        {logs.length ? (
          <ol className="divide-y divide-border font-mono text-xs">
            {logs.map((l, i) => (
              <li key={i} className={cn("whitespace-pre-wrap break-words px-3 py-1.5", TONE[l.kind])}>
                {SAID[l.kind] && <span className="sr-only">{SAID[l.kind]}: </span>}
                {l.text}
              </li>
            ))}
          </ol>
        ) : (
          <p className="px-3 py-3 text-sm text-muted-foreground">The page has logged nothing. Errors and requests show here too.</p>
        )}
      </div>
    </section>
  );
}
