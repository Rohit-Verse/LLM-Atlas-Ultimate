"use client";

import * as React from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { announce } from "@/lib/atlas-events";
import type { Block } from "@/lib/learn/types";
import { useLearnStore } from "@/lib/store/learn-store";
import { cn } from "@/lib/utils";
import { RichText } from "./rich-text";

type Quiz = Extract<Block, { type: "quiz" }>;

/** The answers to choose from: one, or several where several are right. */
export function Choices({ block, picked, onPick, checked }: { block: Quiz; picked: number[]; onPick: (i: number) => void; checked: boolean }) {
  const answers = [block.answer].flat();
  const many = answers.length > 1;
  return (
    <>
      {many && <p className="-mt-1.5 mb-3 text-sm text-muted-foreground">More than one is right.</p>}
      <div role={many ? "group" : "radiogroup"} aria-label={block.question} className="grid gap-1.5">
        {block.options.map((o, i) => {
          const mine = picked.includes(i);
          const good = answers.includes(i);
          return (
            <button
              key={i}
              type="button"
              role={many ? "checkbox" : "radio"}
              aria-checked={mine}
              disabled={checked}
              onClick={() => onPick(i)}
              className={cn(
                "flex min-h-[2.375rem] items-center gap-2.5 rounded-[0.625rem] border px-3.5 py-2 text-left text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                !checked && (mine ? "border-foreground bg-surface-2" : "border-border-strong hover:bg-surface-2"),
                checked && (good ? "border-success" : mine ? "border-danger" : "border-border text-muted-foreground"),
              )}
            >
              <span className="min-w-0 flex-1">{o}</span>
              {checked && good && <Check className="size-4 shrink-0 text-success" aria-label="Right" />}
              {checked && mine && !good && <X className="size-4 shrink-0 text-danger" aria-label="Wrong" />}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function Verdict({ right, children }: { right: boolean; children: string }) {
  return (
    <div role="status" className="mt-3 text-body text-soft">
      <strong className={right ? "text-success" : "text-danger"}>{right ? "Right." : "Not this one."}</strong> <RichText className="inline [&>p]:inline">{children}</RichText>
    </div>
  );
}

/** A question in a lesson. */
export function QuizBlock({ block }: { block: Quiz }) {
  const known = useLearnStore((s) => s.quizzes[block.id]?.correct);
  const answerQuiz = useLearnStore((s) => s.answerQuiz);
  const answers = [block.answer].flat();
  const [picked, setPicked] = React.useState<number[]>([]);
  const [checked, setChecked] = React.useState(false);
  const right = picked.length === answers.length && picked.every((i) => answers.includes(i));

  const settle = (choice: number[]) => {
    const ok = choice.length === answers.length && choice.every((i) => answers.includes(i));
    setChecked(true);
    answerQuiz(block.id, ok, block.points);
    announce(ok ? "Right" : "Not this one");
  };
  const pick = (i: number) => {
    // With one answer, choosing it is answering.
    const next = answers.length > 1 ? (picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]) : [i];
    setPicked(next);
    if (answers.length === 1) settle(next);
  };

  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-4 sm:px-5">
      <p className="mb-3 text-body font-semibold">{block.question}</p>
      <Choices block={block} picked={picked} onPick={pick} checked={checked} />
      {checked && <Verdict right={right}>{block.explain}</Verdict>}
      <div className="mt-3 flex min-h-8 items-center gap-3 text-sm text-muted-foreground">
        {checked ? (
          <Button
            size="sm"
            onClick={() => {
              setChecked(false);
              setPicked([]);
            }}
          >
            Try again
          </Button>
        ) : (
          answers.length > 1 && (
            <Button size="sm" variant="primary" disabled={!picked.length} onClick={() => settle(picked)}>
              Check
            </Button>
          )
        )}
        {known && !checked && "You had this right before."}
      </div>
    </div>
  );
}
