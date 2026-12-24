"use client";

import { reportAccessError } from "@/lib/billing/access-notice";
import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { RichText } from "./rich-text";
import { useLearnStore } from "@/lib/store/learn-store";
import { useUIStore } from "@/lib/store/ui-store";
import { ModelPicker } from "@/components/catalog/model-picker";
import { useKeysStore } from "@/lib/store/keys-store";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { MAX_CRITERION_SCORE, type Block, type GradeResult } from "@/lib/learn/types";
import { isPassing } from "@/lib/learn/grading";
import { announce } from "@/lib/atlas-events";
import { cn } from "@/lib/utils";

type ExerciseBlock = Extract<Block, { type: "exercise" }>;

/**
 * A graded practical.
 *
 * The rubric is shown *before* submission, deliberately: a student who can see
 * what full marks means can aim at it, and a grade against hidden criteria is
 * an opinion rather than an assessment. Only the submission is posted — the
 * rubric the server grades against is read from the curriculum, never from the
 * client.
 */
export function ExerciseBlock({ block }: { block: ExerciseBlock }) {
  const record = useLearnStore((s) => s.exercises[block.id]);
  const recordGrade = useLearnStore((s) => s.recordGrade);
  const activeModelId = useUIStore((s) => s.activeModelId);
  const setActiveModel = useUIStore((s) => s.setActiveModel);
  const setKeyModalOpen = useKeysStore((s) => s.setKeyModalOpen);
  const keyHeaders = useUserKeyHeaders();

  const [text, setText] = React.useState(block.starter ?? "");
  const [grading, setGrading] = React.useState(false);
  const [result, setResult] = React.useState<GradeResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [showHint, setShowHint] = React.useState(false);
  const [showRubric, setShowRubric] = React.useState(true);
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  const totalWeight = block.rubric.reduce((n, c) => n + c.weight, 0);
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;

  async function submit() {
    if (!activeModelId) {
      setError("Choose a model to mark it first, beside the button.");
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setGrading(true);
    setError(null);
    announce("Being marked");

    try {
      const res = await fetch("/api/v1/learn/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...keyHeaders },
        body: JSON.stringify({
          exerciseId: block.id,
          submission: text,
          modelId: activeModelId,
        }),
        signal: ctrl.signal,
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (reportAccessError(res.status, data)) {
          // The shell's dialog explains a plan limit or sign-in wall.
        } else if (data?.error === "key_required" || res.status === 402) {
          setKeyModalOpen(true);
        }
        setError(
          data?.message ??
            data?.error ??
            `It could not be marked just now. Your text is still here.`,
        );
        return;
      }

      const grade = data as GradeResult;
      setResult(grade);
      recordGrade(block.id, grade, block.points);
      announce(`Graded ${grade.letter}, ${grade.percent} percent.`);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError((e as Error).message);
    } finally {
      setGrading(false);
      abortRef.current = null;
    }
  }

  return (
    <div className="not-prose overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5 text-sm text-muted-foreground">
        <span>Exercise</span>
        {record && (
          <span
            className={cn(
              "ml-auto tnum font-medium",
              isPassing(record.percent)
                ? "text-success"
                : "text-danger",
            )}
          >
            Best so far {record.letter}, {record.percent.toFixed(0)}%
          </span>
        )}
      </div>

      <div className="p-4 pt-1.5">
        <h3 className="text-lg font-semibold">{block.title}</h3>
        <RichText className="mt-1 text-body text-soft">
          {block.brief}
        </RichText>

        {/* Rubric — visible before submission, by design. */}
        <div className="mt-3">
          <button
            onClick={() => setShowRubric((v) => !v)}
            aria-expanded={showRubric}
            className="flex w-full items-center min-h-9 gap-1.5 text-left text-sm font-medium"
          >
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform",
                !showRubric && "-rotate-90",
              )}
            />
            How it is marked
          </button>
          {showRubric && (
            <ul className="space-y-1.5 pb-2 pl-5">
              {block.rubric.map((c) => (
                <li key={c.id} className="flex gap-3 text-sm">
                  <span className="tnum w-9 shrink-0 text-right text-muted-foreground">
                    {Math.round((c.weight / totalWeight) * 100)}%
                  </span>
                  <span>
                    <span className="font-medium">{c.label}</span>
                    <span className="text-muted-foreground">: {c.descriptor}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <label htmlFor={`ex-${block.id}`} className="sr-only">
          Your submission
        </label>
        <textarea
          id={`ex-${block.id}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={12}
          spellCheck
          placeholder="Write your answer here"
          className="mt-3 w-full resize-y rounded-xl border border-border-strong bg-background p-3 text-body leading-relaxed outline-none transition-colors focus-visible:border-action"
        />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={submit}
            disabled={grading || text.trim().length < 40}
          >
            {grading ? (
              <>
                Marking
              </>
            ) : (
              <>
                {record ? "Mark it again" : "Have it marked"}
              </>
            )}
          </Button>
          {block.hint && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowHint((v) => !v)}
            >
              {showHint ? "Hide hint" : "Hint"}
            </Button>
          )}
          {block.starter && text !== block.starter && (
            <Button variant="ghost" size="sm" onClick={() => setText(block.starter!)}>
              Start again
            </Button>
          )}
          <span className="ml-auto text-xs tnum text-muted-foreground">
            {wordCount} words
          </span>
          {/* The grader is a model, so which model it is belongs next to the
              button that invokes it — not in a top bar the student has to go
              hunting for after being told to. */}
          <ModelPicker
            value={activeModelId}
            onChange={setActiveModel}
            disabled={grading}
            align="end"
            className="h-8 max-w-[11rem] text-xs"
            placeholder="Model that marks"
          />
        </div>

        <AnimatePresence initial={false}>
          {showHint && block.hint && (
            <motion.p
              initial={{ height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-2 overflow-hidden text-sm text-soft"
            >
              {block.hint}
            </motion.p>
          )}
        </AnimatePresence>

        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}

        {result && <GradeCard result={result} rubric={block.rubric} />}
      </div>
    </div>
  );
}

function GradeCard({
  result,
  rubric,
}: {
  result: GradeResult;
  rubric: ExerciseBlock["rubric"];
}) {
  const passed = isPassing(result.percent);
  const labelOf = (id: string) => rubric.find((c) => c.id === id)?.label ?? id;

  return (
    <motion.div
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      className="mt-4 border-t border-border"
    >
      <div className="flex items-center gap-4 py-3">
        <div
          className={cn(
            "shrink-0 font-display text-headline",
            passed
              ? "text-success"
              : "text-danger",
          )}
        >
          {result.letter}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold tnum">
            {result.percent.toFixed(1)}%
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {result.gradePoints.toFixed(1)} of 4
            </span>
          </p>
          <p className="mt-0.5 text-sm text-soft">
            {result.feedback}
          </p>
        </div>
      </div>

      <ul className="space-y-3 py-3">
        {result.criteria.map((c) => (
          <li key={c.id}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{labelOf(c.id)}</span>
              <span className="shrink-0 text-xs tnum text-muted-foreground">
                {c.score} of {MAX_CRITERION_SCORE}
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-surface-3">
              <motion.div
                className={cn(
                  "h-full rounded-full",
                  c.score >= 3
                    ? "bg-success"
                    : c.score >= 2
                      ? "bg-chart-2"
                      : "bg-danger",
                )}
                initial={{ width: 0 }}
                animate={{ width: `${(c.score / MAX_CRITERION_SCORE) * 100}%` }}
                transition={{ duration: 0.5, delay: 0.1 }}
              />
            </div>
            {c.comment && (
              <p className="mt-1 text-sm text-muted-foreground">
                {c.comment}
              </p>
            )}
          </li>
        ))}
      </ul>

      {(result.strengths.length > 0 || result.improvements.length > 0) && (
        <div className="grid grid-cols-1 gap-4 border-t border-border py-3 sm:grid-cols-2">
          {result.strengths.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">
                What worked
              </p>
              <ul className="list-disc space-y-0.5 pl-5 text-sm text-soft">
                {result.strengths.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {result.improvements.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">
                Next time
              </p>
              <ul className="list-disc space-y-0.5 pl-5 text-sm text-soft">
                {result.improvements.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <p className="border-t border-border pt-2.5 text-xs text-muted-foreground">
        Marked by {result.gradedBy ?? "the model you chose"} against the points above. Your best mark is kept.
      </p>
    </motion.div>
  );
}
