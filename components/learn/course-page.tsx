"use client";

import * as React from "react";
import { Circle, CircleCheck, Search } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/segmented";
import { useGo } from "@/components/workbench/use-go";
import { findLessons, type LessonLine, type Part } from "@/lib/learn/outline";
import { useLearnStore } from "@/lib/store/learn-store";
import { CourseClimb } from "./climb";
import { useMissed } from "./use-progress";

export const lessonHref = (id: string) => `/learn/${encodeURIComponent(id)}`;

/** The whole course: how far you are, and one part of it at a time. */
export function CoursePage({ parts }: { parts: Part[] }) {
  const { startNew } = useGo();
  const finished = useLearnStore((s) => s.completedLessons);
  const saved = useLearnStore((s) => s.bookmarks);
  const missed = useMissed();

  const all = React.useMemo(() => parts.flatMap((p) => p.lessons), [parts]);
  const done = all.filter((l) => finished[l.id]).length;
  const next = all.find((l) => !finished[l.id]);
  const current = parts.find((p) => p.lessons.includes(next!)) ?? parts[parts.length - 1];

  const [chosen, setChosen] = React.useState<string | null>(null);
  const part = parts.find((p) => p.id === chosen) ?? current;
  const [query, setQuery] = React.useState("");
  const [only, setOnly] = React.useState<{ open?: boolean; saved?: boolean; exercise?: boolean }>({});

  const looking = !!query.trim() || Object.values(only).some(Boolean);
  const found = looking
    ? findLessons(parts, query).filter((l) => (!only.open || !finished[l.id]) && (!only.saved || saved.includes(l.id)) && (!only.exercise || l.exercise))
    : [];
  const clear = () => {
    setQuery("");
    setOnly({});
  };
  const partDone = part.lessons.filter((l) => finished[l.id]).length;

  return (
    <Page
      title="Learn"
      heading="Learn"
      about={`${all.length} short lessons, from your first token to a system you can run.${done ? ` You have done ${done}.` : ""}`}
      bar={
        <>
          <Button size="sm" variant="ghost" asChild>
            <AppLink href="/learn/practice">{missed ? `Practice, ${missed} to repeat` : "Practice"}</AppLink>
          </Button>
          <Button size="sm" variant="ghost" asChild>
            <AppLink href="/learn/results">Results</AppLink>
          </Button>
        </>
      }
      tools={
        <>
          <div className="relative w-full sm:w-56">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search lessons" placeholder="Find a lesson" className="pl-9" />
          </div>
          {next && (
            <Button variant="primary" asChild>
              <AppLink href={lessonHref(next.id)}>{done ? "Continue" : "Start"}</AppLink>
            </Button>
          )}
        </>
      }
    >
      <CourseClimb
        parts={parts.map((p) => ({ id: p.id, title: p.title, done: p.lessons.filter((l) => finished[l.id]).length, total: p.lessons.length }))}
        value={part.id}
        onChange={(id) => {
          setChosen(id);
          clear();
        }}
      />

      <div className="mt-5 flex flex-wrap gap-2">
        <Toggle on={!!only.open} onClick={() => setOnly({ ...only, open: !only.open })}>
          Not done yet
        </Toggle>
        <Toggle on={!!only.exercise} onClick={() => setOnly({ ...only, exercise: !only.exercise })}>
          With an exercise
        </Toggle>
        {(saved.length > 0 || only.saved) && (
          <Toggle on={!!only.saved} onClick={() => setOnly({ ...only, saved: !only.saved })}>
            Saved
          </Toggle>
        )}
      </div>

      {looking ? (
        found.length ? (
          <section className="mt-6">
            <h2 className="mb-2 text-lg font-semibold">{found.length === 1 ? "1 lesson" : `${found.length} lessons`}</h2>
            <Lessons lessons={found} finished={finished} next={next?.id} />
          </section>
        ) : (
          <Empty title="No lesson like that" actions={<Button onClick={clear}>Show all lessons</Button>}>
            Try one word, such as “tokens” or “agents”.
          </Empty>
        )
      ) : (
        <section className="mt-6">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-lg font-semibold">{part.title}</h2>
            <span className="tnum text-sm text-muted-foreground">
              {partDone} of {part.lessons.length} done
            </span>
          </div>
          <p className="mb-3 mt-0.5 max-w-[70ch] text-soft">{part.blurb}</p>
          <Lessons lessons={part.lessons} finished={finished} next={next?.id} />
          <div className="mt-5 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => startNew("code", `Set up a small exercise so I can practise ${part.title.toLowerCase()} for language models: a starter file, a task in three steps, and a check that tells me when it works. Then wait for me.`)}>
              Practise this in Code
            </Button>
            <Button size="sm" onClick={() => startNew("chat", `I am learning about ${part.title.toLowerCase()} for language models. What should I understand first, and why does it matter?`)}>
              Ask about {part.title.toLowerCase()}
            </Button>
          </div>
        </section>
      )}
    </Page>
  );
}

function Lessons({ lessons, finished, next }: { lessons: (LessonLine & { part?: string })[]; finished: Record<string, string>; next?: string }) {
  return (
    <ul className="border-t border-border">
      {lessons.map((l) => {
        const done = !!finished[l.id];
        const Mark = done ? CircleCheck : Circle;
        return (
          <li key={l.id} className="border-b border-border">
            <AppLink href={lessonHref(l.id)} className="-mx-2.5 flex min-h-12 items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
              <Mark aria-label={done ? "Done" : "Not done"} className={done ? "size-4 shrink-0 text-chart-1" : "size-4 shrink-0 text-muted-foreground"} />
              <span className="min-w-0 flex-1">
                <span className={done ? "block text-soft" : "block font-medium"}>{l.title}</span>
                {l.part && <span className="block text-sm text-muted-foreground">{l.part}</span>}
              </span>
              {l.exercise && <span className="hidden shrink-0 text-sm text-muted-foreground sm:block">Exercise</span>}
              <span className="w-24 shrink-0 text-right text-sm text-muted-foreground">{done ? "Read again" : l.id === next ? "Next" : `${l.minutes} minutes`}</span>
            </AppLink>
          </li>
        );
      })}
    </ul>
  );
}
