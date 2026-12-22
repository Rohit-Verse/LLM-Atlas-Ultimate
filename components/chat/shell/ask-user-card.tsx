"use client";

import * as React from "react";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * A question the model asked (`ask_user`), waiting for an answer.
 *
 * The run is paused on it. Options answer in one click; anything else is typed
 * in the composer, which sends the answer while this card is open. "Skip"
 * answers with nothing, and the model is told to make its own choice.
 */
export function AskUserCard({
  question,
  options,
  onAnswer,
}: {
  question: string;
  options?: string[];
  onAnswer: (answer: string) => void;
}) {
  const first = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, [question]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-2">
      <div
        role="dialog"
        aria-modal="false"
        aria-label="Atlas has a question"
        className="rounded-xl border border-action/40 bg-surface-2/60 p-3 shadow-lift"
      >
        <div className="flex items-start gap-2">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-action" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-foreground">{question}</p>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-6">
          {options?.map((o, i) => (
            <Button
              key={o}
              ref={i === 0 ? first : undefined}
              size="sm"
              variant={i === 0 ? "primary" : "outline"}
              onClick={() => onAnswer(o)}
            >
              {o}
            </Button>
          ))}
          <span className="text-xs text-muted-foreground">
            {options?.length ? "or type an answer below" : "Type your answer below"}
          </span>
          <Button
            ref={options?.length ? undefined : first}
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => onAnswer("")}
          >
            Skip
          </Button>
        </div>
      </div>
    </div>
  );
}
