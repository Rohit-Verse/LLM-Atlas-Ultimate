"use client";

import * as React from "react";
import { Check, Circle, Loader2 } from "lucide-react";
import type { TodoItem } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

/**
 * The checklist the model keeps with `todo_write`, as it last wrote it.
 *
 * In the reply rather than in a side panel: it is how a multi-step answer says
 * where it has got to, and that belongs next to the answer. The item in
 * progress spins only while the reply is still being written.
 */
export function TodoList({ todos, live }: { todos: TodoItem[]; live: boolean }) {
  if (!todos.length) return null;
  const done = todos.filter((t) => t.status === "completed").length;
  return (
    <div className="my-2 rounded-xl border border-border bg-surface-2/40 px-3 py-2">
      <div className="mb-1 flex items-center justify-between text-2xs text-muted-foreground">
        <span className="font-medium text-foreground/80">Checklist</span>
        <span className="tnum">
          {done} of {todos.length} done
        </span>
      </div>
      <ul className="space-y-1">
        {todos.map((t, i) => (
          <li key={`${i}-${t.content}`} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center" aria-hidden>
              {t.status === "completed" ? (
                <Check className="size-3.5 text-action" />
              ) : t.status === "in_progress" ? (
                live ? (
                  <Loader2 className="size-3.5 animate-spin text-action" />
                ) : (
                  <Circle className="size-2.5 fill-current text-action" />
                )
              ) : (
                <Circle className="size-3 text-muted-foreground/60" />
              )}
            </span>
            <span
              className={cn(
                "min-w-0",
                t.status === "completed" && "text-muted-foreground line-through decoration-border-strong",
                t.status === "in_progress" && "font-medium text-foreground",
              )}
            >
              {t.content}
              <span className="sr-only">
                {t.status === "completed" ? " (done)" : t.status === "in_progress" ? " (in progress)" : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
