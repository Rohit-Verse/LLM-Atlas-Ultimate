"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bookmark, ChevronRight, CircleCheck } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useGo } from "@/components/workbench/use-go";
import { announce } from "@/lib/atlas-events";
import type { Place } from "@/lib/learn/outline";
import type { Lesson, Track } from "@/lib/learn/types";
import { useLearnStore } from "@/lib/store/learn-store";
import { usePanels } from "@/lib/store/panels-store";
import { cn } from "@/lib/utils";
import { BlockView, headingId } from "./blocks";
import { lessonHref } from "./course-page";
import { MEASURE_CLASS, ReadingPrefsMenu, SIZE_CLASS } from "./reading-prefs";
import { ReferenceList } from "./references";
import { Rewards } from "./rewards";

/** One lesson, to be read from top to bottom. What can be tried is inside the text. */
export function LessonPage({ lesson, place }: { lesson: Lesson; place: Place }) {
  const router = useRouter();
  const { startNew } = useGo();
  const prefs = useLearnStore((s) => s.readingPrefs);
  const done = useLearnStore((s) => !!s.completedLessons[lesson.id]);
  const saved = useLearnStore((s) => s.bookmarks.includes(lesson.id));
  const note = useLearnStore((s) => s.notes[lesson.id] ?? "");
  const { completeLesson, toggleBookmark, setNote, setCurrentLesson } = useLearnStore.getState();
  const { part, number, prev, next } = place;

  React.useEffect(() => setCurrentLesson(lesson.id), [setCurrentLesson, lesson.id]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const to = e.key === "[" ? prev : e.key === "]" ? next : undefined;
      if (to) router.push(lessonHref(to.id));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, router]);

  const finish = () => {
    if (!done) {
      // Of the part it only looks at which lessons there are.
      completeLesson(lesson, part as unknown as Track);
      announce(`${lesson.title} is done`);
    }
    router.push(next ? lessonHref(next.id) : "/learn/results");
  };

  const headings = lesson.blocks.flatMap((b) => (b.type === "h" ? [{ id: b.id ?? headingId(b.text), text: b.text }] : []));

  return (
    <Page
      title="Learn"
      narrow
      bar={
        <>
          <ReadingPrefsMenu />
          <IconButton label={saved ? "Remove from saved" : "Save this lesson"} on={saved} aria-pressed={saved} className="size-9" onClick={() => toggleBookmark(lesson.id)}>
            <Bookmark className={saved ? "fill-current" : undefined} />
          </IconButton>
        </>
      }
    >
      <Rewards />
      <AppLink href="/learn" className="mb-3 inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All lessons
      </AppLink>
      <article>
        <h1 className="text-pretty font-display text-headline">{lesson.title}</h1>
        <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
          Lesson {number} of {part.lessons.length} in {part.title}, {lesson.minutes} minutes
          {done && (
            <span className="inline-flex items-center gap-1 text-foreground">
              , done <CircleCheck className="size-4 text-chart-1" aria-hidden />
            </span>
          )}
        </p>
        <div className={cn("mt-6", SIZE_CLASS[prefs.size])}>
          <p className={cn("text-pretty text-soft", MEASURE_CLASS[prefs.measure])}>{lesson.summary}</p>
          <div className="mt-5 grid gap-1 border-y border-border py-3 text-body">
            <Fold label="After this you can">
              <ul className="list-disc space-y-1 pl-5 text-soft">
                {lesson.objectives.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
            </Fold>
            {headings.length > 1 && (
              <Fold label="In this lesson">
                <ul className="space-y-1">
                  {headings.map((h) => (
                    <li key={h.id}>
                      <a href={`#${h.id}`} className="text-soft underline-offset-4 hover:text-foreground hover:underline">
                        {h.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </Fold>
            )}
          </div>

          <div className="mt-6 space-y-5">
            {lesson.blocks.map((block, i) => (
              <div key={i} className={block.type === "p" || block.type === "callout" || block.type === "steps" ? MEASURE_CLASS[prefs.measure] : undefined}>
                <BlockView block={block} keyTerms={lesson.keyTerms} lessonId={lesson.id} />
              </div>
            ))}
          </div>
        </div>
        {!!lesson.references?.length && <ReferenceList references={lesson.references} className="mt-10" />}
      </article>

      <section className="mt-10">
        <label htmlFor="lesson-note" className="text-lg font-semibold">
          Your notes
        </label>
        <textarea
          id="lesson-note"
          value={note}
          onChange={(e) => setNote(lesson.id, e.target.value)}
          rows={note ? 6 : 2}
          placeholder="Only you see these. They stay in this browser."
          className="mt-2 w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-body placeholder:text-faint focus-visible:border-action focus-visible:outline-none"
        />
      </section>

      <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-border pt-5">
        <Button variant="primary" onClick={finish}>
          {done ? (next ? "Next lesson" : "See your results") : next ? "Done, next lesson" : "Done"}
        </Button>
        <Button onClick={() => usePanels.getState().setAsk(true)}>Ask about this lesson</Button>
        <Button onClick={() => startNew("code", `Set up a small exercise that lets me practise what this lesson teaches: “${lesson.title}”. ${lesson.summary} Give me a starter file, a task in three steps, and a check that tells me when it works. Then wait for me.`)}>Practise in Code</Button>
        <span className="ml-auto text-sm text-muted-foreground">{next && `Next: ${next.title}`}</span>
      </div>
      {prev && (
        <p className="mt-3 text-sm text-muted-foreground">
          Before this:{" "}
          <AppLink href={lessonHref(prev.id)} className="underline-offset-4 hover:text-foreground hover:underline">
            {prev.title}
          </AppLink>
        </p>
      )}
    </Page>
  );
}

function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        {label}
      </summary>
      <div className="pb-2 pl-[1.375rem] pt-0.5">{children}</div>
    </details>
  );
}
