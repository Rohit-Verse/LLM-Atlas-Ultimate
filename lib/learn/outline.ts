import type { Difficulty, Lesson, Track } from "./types";

/**
 * The course without its texts.
 *
 * The lessons are longer than all the code that shows them, so the page that
 * lists them is given this by the server and a lesson's page gets that lesson.
 */

export interface LessonLine {
  id: string;
  title: string;
  summary: string;
  minutes: number;
  difficulty: Difficulty;
  /** There is something to write that gets marked. */
  exercise: boolean;
}

export interface Part {
  id: string;
  title: string;
  blurb: string;
  lessons: LessonLine[];
}

const line = (l: Lesson): LessonLine => ({
  id: l.id,
  title: l.title,
  summary: l.summary,
  minutes: l.minutes,
  difficulty: l.difficulty,
  exercise: l.blocks.some((b) => b.type === "exercise"),
});

export const outline = (tracks: readonly Track[]): Part[] => tracks.map((t) => ({ id: t.id, title: t.title, blurb: t.blurb, lessons: t.lessons.map(line) }));

/** What one lesson's page needs to know about the rest. */
export interface Place {
  part: Part;
  /** From one, within its part. */
  number: number;
  prev?: { id: string; title: string };
  next?: { id: string; title: string };
}

export function placeOf(parts: readonly Part[], lessonId: string): Place | undefined {
  const all = parts.flatMap((p) => p.lessons);
  const at = all.findIndex((l) => l.id === lessonId);
  const part = parts.find((p) => p.lessons.some((l) => l.id === lessonId));
  if (at < 0 || !part) return undefined;
  const brief = (l?: LessonLine) => l && { id: l.id, title: l.title };
  return { part, number: part.lessons.findIndex((l) => l.id === lessonId) + 1, prev: brief(all[at - 1]), next: brief(all[at + 1]) };
}

/** Lessons with these words in their title, summary, part or level. */
export function findLessons(parts: readonly Part[], query: string): (LessonLine & { part: string })[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return parts.flatMap((p) => p.lessons.filter((l) => words.every((w) => `${l.title} ${l.summary} ${p.title} ${l.difficulty}`.toLowerCase().includes(w))).map((l) => ({ ...l, part: p.title })));
}
