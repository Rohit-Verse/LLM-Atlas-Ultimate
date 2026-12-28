import type { Metadata } from "next";
import NotFound from "@/app/not-found";
import { LessonPage } from "@/components/learn/lesson-page";
import { Root } from "@/components/page/root";
import { getLesson, TRACKS } from "@/lib/learn/curriculum";
import { outline, placeOf } from "@/lib/learn/outline";

type Params = { params: Promise<{ lesson: string }> };

export const generateStaticParams = () => TRACKS.flatMap((t) => t.lessons.map((l) => ({ lesson: l.id })));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const lesson = getLesson((await params).lesson);
  return lesson ? { title: lesson.title, description: lesson.summary } : { title: "Lesson not found", robots: { index: false } };
}

export default async function OneLessonPage({ params }: Params) {
  const lesson = getLesson((await params).lesson);
  const place = lesson && placeOf(outline(TRACKS), lesson.id);
  if (!lesson || !place)
    return (
      <Root>
        <NotFound />
      </Root>
    );
  return (
    <Root>
      <LessonPage key={lesson.id} lesson={lesson} place={place} />
    </Root>
  );
}
