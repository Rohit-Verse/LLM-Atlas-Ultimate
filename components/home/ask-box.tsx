"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ComposerBox } from "@/components/conversation/composer-box";
import { navigateTo } from "@/lib/nav/document-routes";
import { leaveQuestion } from "@/lib/workbench/surfaces";
import { cn } from "@/lib/utils";

/** The message box of Chat, on the home page. What is asked here is answered there. */
export function AskBox({ ideas = [], className }: { ideas?: readonly string[]; className?: string }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [going, setGoing] = React.useState(false);
  const ask = (question: string) => {
    const q = question.trim();
    if (!q || going) return;
    setGoing(true);
    leaveQuestion("chat", q);
    navigateTo("/chat", router.push);
  };
  return (
    <div className={className}>
      <ComposerBox value={text} onChange={setText} onSend={() => ask(text)} disabled={going} placeholder="Ask anything, or describe an app" label="Ask Atlas" />
      {ideas.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {ideas.map((i) => (
            <button
              key={i}
              type="button"
              disabled={going}
              onClick={() => ask(i)}
              className={cn(
                "min-h-9 rounded-full border border-border-strong bg-background px-3.5 text-left text-sm text-soft transition-colors hover:bg-surface-2 hover:text-foreground",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50",
              )}
            >
              {i}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
