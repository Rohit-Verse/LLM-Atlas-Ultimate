"use client";

import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { announce } from "@/lib/atlas-events";
import { TRACKS } from "@/lib/learn/curriculum";
import { buildSession, reviewCounts, type ReviewItem, type ReviewReason } from "@/lib/learn/practice";
import { useLearnStore } from "@/lib/store/learn-store";
import { lessonHref } from "./course-page";
import { PredictBlock, SortBlock } from "./practice-blocks";
import { Choices, Verdict } from "./quiz-block";
import { Rewards } from "./rewards";
import { useProgress } from "./use-progress";

const MOST = 12;
const WHY: Record<ReviewReason, string> = { missed: "You missed this before", new: "New to you", shaky: "Right on the second try", due: "Worth repeating" };

/**
 * Questions about what has been read, the ones that went wrong first. Nothing
 * comes up before its lesson is done, or it would give the lesson away.
 */
export function PracticePage() {
  const progress = useProgress();
  const [round, setRound] = React.useState<ReviewItem[] | null>(null);
  const [at, setAt] = React.useState(0);
  const [right, setRight] = React.useState<Record<string, boolean>>({});
  const counts = React.useMemo(() => reviewCounts(TRACKS, progress), [progress]);

  const start = () => {
    // Chosen once: made again after each answer, the cards would change places.
    const next = buildSession(TRACKS, progress, MOST);
    setRound(next);
    setAt(0);
    setRight({});
    announce(`${next.length} questions`);
  };
  const item = round?.[at];

  return (
    <Page title="Learn" narrow>
      <Rewards />
      <AppLink href="/learn" className="mb-3 inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All lessons
      </AppLink>
      <h1 className="font-display text-headline">Practice</h1>

      {!round ? (
        counts.total ? (
          <>
            <p className="mt-1.5 max-w-[60ch] text-body text-soft">Short questions about what you have read. What you missed comes first, and what you know rests longer each time.</p>
            <ul className="mt-6 border-t border-border">
              {(Object.keys(WHY) as ReviewReason[]).map(
                (r) =>
                  counts[r] > 0 && (
                    <li key={r} className="flex min-h-11 items-center justify-between border-b border-border">
                      {WHY[r]}
                      <span className="tnum font-medium">{counts[r]}</span>
                    </li>
                  ),
              )}
            </ul>
            <Button variant="primary" className="mt-5" onClick={start}>
              Start with {Math.min(MOST, counts.total)} {counts.total === 1 ? "question" : "questions"}
            </Button>
          </>
        ) : (
          <Empty
            title="Nothing to practise yet"
            actions={
              <Button asChild>
                <AppLink href="/learn">Choose a lesson</AppLink>
              </Button>
            }
          >
            Finish a lesson, and its questions and words come up here.
          </Empty>
        )
      ) : item ? (
        <div className="mt-5">
          <div className="mb-5 flex items-center gap-3 text-sm text-muted-foreground">
            <span className="tnum shrink-0">
              {at + 1} of {round.length}
            </span>
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3">
              <span className="block h-full rounded-full bg-chart-1 transition-[width] duration-300" style={{ width: `${(at / round.length) * 100}%` }} />
            </span>
            <Button size="sm" variant="ghost" onClick={() => setRound(null)}>
              Stop
            </Button>
          </div>
          <p className="mb-2 text-sm text-muted-foreground">
            {WHY[item.reason]}, from{" "}
            <AppLink href={lessonHref(item.lessonId)} className="underline underline-offset-4 hover:text-foreground">
              {item.lessonTitle}
            </AppLink>
          </p>
          <Card
            key={item.id}
            item={item}
            onDone={(ok) => {
              setRight((r) => ({ ...r, [item.id]: ok }));
              setAt(at + 1);
            }}
          />
        </div>
      ) : (
        <Finished round={round} right={right} onAgain={start} />
      )}
    </Page>
  );
}

function Card({ item, onDone }: { item: ReviewItem; onDone: (right: boolean) => void }) {
  if (item.kind === "term" && item.term) return <Word item={item} onDone={onDone} />;
  if (item.block?.type === "quiz") return <Question block={item.block} onDone={onDone} />;
  if (item.block?.type !== "predict" && item.block?.type !== "sort") return null;
  return <Drill item={item} onDone={onDone} />;
}

/** These two check and keep their own answers, so the answer is read back from there. */
function Drill({ item, onDone }: { item: ReviewItem; onDone: (right: boolean) => void }) {
  const tries = useLearnStore((s) => s.practice[item.id]?.attempts ?? 0);
  const right = useLearnStore((s) => s.practice[item.id]?.correct ?? false);
  const [before] = React.useState(tries);
  return (
    <>
      {item.block?.type === "sort" ? <SortBlock block={item.block} /> : item.block?.type === "predict" ? <PredictBlock block={item.block} /> : null}
      <Button className="mt-4" onClick={() => onDone(tries > before && right)}>
        {tries > before ? "Next" : "Skip"}
      </Button>
    </>
  );
}

function Question({ block, onDone }: { block: Extract<NonNullable<ReviewItem["block"]>, { type: "quiz" }>; onDone: (right: boolean) => void }) {
  const recordPractice = useLearnStore((s) => s.recordPractice);
  const answerQuiz = useLearnStore((s) => s.answerQuiz);
  const answers = React.useMemo(() => [block.answer].flat(), [block.answer]);
  const [picked, setPicked] = React.useState<number[]>([]);
  const [checked, setChecked] = React.useState(false);
  const right = picked.length === answers.length && picked.every((i) => answers.includes(i));

  const pick = (i: number) => {
    if (checked) return;
    setPicked(answers.length > 1 ? (picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]) : [i]);
  };
  const check = () => {
    if (!picked.length) return;
    setChecked(true);
    // Kept in both places: one says when it comes back, the other is what the lesson shows.
    recordPractice(block.id, right);
    answerQuiz(block.id, right, block.points);
  };

  const now = React.useRef({ pick, go: () => {} });
  now.current = { pick, go: () => (checked ? onDone(right) : check()) };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const n = Number(e.key);
      if (e.key === "Enter" && !(e.target as HTMLElement | null)?.closest("a, [data-go]")) {
        e.preventDefault();
        now.current.go();
      } else if (n >= 1 && n <= block.options.length) {
        e.preventDefault();
        now.current.pick(n - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [block.options.length]);

  return (
    <div>
      <p className="mb-3 text-lg font-medium">{block.question}</p>
      <Choices block={block} picked={picked} onPick={pick} checked={checked} />
      {checked && <Verdict right={right}>{block.explain}</Verdict>}
      <Button data-go variant="primary" className="mt-4" disabled={!picked.length} onClick={() => now.current.go()}>
        {checked ? "Next" : "Check"}
      </Button>
      <p className="mt-3 hidden text-xs text-muted-foreground sm:block">Keys 1 to {block.options.length} choose, Enter goes on.</p>
    </div>
  );
}

function Word({ item, onDone }: { item: ReviewItem; onDone: (right: boolean) => void }) {
  const recordPractice = useLearnStore((s) => s.recordPractice);
  const [open, setOpen] = React.useState(false);
  const say = (knew: boolean) => {
    recordPractice(item.id, knew);
    onDone(knew);
  };
  return (
    <div className="rounded-xl border border-border bg-surface px-5 py-8 text-center">
      <p className="text-lg font-semibold">{item.term!.term}</p>
      {open ? (
        <>
          <p className="mx-auto mt-2 max-w-[56ch] text-body text-soft">{item.term!.definition}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button onClick={() => say(false)}>Not yet</Button>
            <Button variant="primary" onClick={() => say(true)}>
              I knew it
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted-foreground">Say what it means, then look.</p>
          <Button className="mt-5" onClick={() => setOpen(true)}>
            Show the meaning
          </Button>
        </>
      )}
    </div>
  );
}

function Finished({ round, right, onAgain }: { round: ReviewItem[]; right: Record<string, boolean>; onAgain: () => void }) {
  const good = round.filter((i) => right[i.id]).length;
  const wrong = round.filter((i) => !right[i.id]);
  const lessons = [...new Map(wrong.map((i) => [i.lessonId, i.lessonTitle]))];
  return (
    <div className="mt-5">
      <p className="text-lg font-semibold">
        {good} of {round.length} right
      </p>
      <p className="mt-1 text-soft">{wrong.length ? "What you missed comes back sooner than the rest." : "All of them. They will rest for longer now."}</p>
      {lessons.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-body font-semibold">Worth reading again</h2>
          <ul className="border-t border-border">
            {lessons.map(([id, title]) => (
              <li key={id} className="border-b border-border">
                <AppLink href={lessonHref(id)} className="-mx-2.5 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2.5 transition-colors hover:bg-surface-2">
                  {title}
                  <span className="text-sm text-muted-foreground">{wrong.filter((w) => w.lessonId === id).length} missed</span>
                </AppLink>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-6 flex gap-2">
        <Button variant="primary" onClick={onAgain}>
          Practise again
        </Button>
        <Button asChild>
          <AppLink href="/learn">Back to the lessons</AppLink>
        </Button>
      </div>
    </div>
  );
}
