"use client";

import * as React from "react";
import { useShallow } from "zustand/react/shallow";
import type { ProgressState } from "@/lib/learn/progress";
import { useLearnStore } from "@/lib/store/learn-store";

/** What has been done in the course. Not the notes, which change with every letter typed. */
export function useProgress(): ProgressState {
  return useLearnStore(
    useShallow((s) => ({
      completedLessons: s.completedLessons,
      quizzes: s.quizzes,
      exercises: s.exercises,
      practice: s.practice,
      xp: s.xp,
      streak: s.streak,
      longestStreak: s.longestStreak,
      lastActiveDay: s.lastActiveDay,
      trackBonuses: s.trackBonuses,
    })),
  );
}

/** How many things got wrong before are waiting. The texts they are in are only loaded for somebody who has begun. */
export function useMissed(): number {
  const progress = useProgress();
  const [missed, setMissed] = React.useState(0);
  React.useEffect(() => {
    if (!Object.keys(progress.quizzes).length && !Object.keys(progress.practice).length) return setMissed(0);
    let gone = false;
    void Promise.all([import("@/lib/learn/practice"), import("@/lib/learn/curriculum")])
      .then(([{ reviewCounts }, { TRACKS }]) => !gone && setMissed(reviewCounts(TRACKS, progress).missed))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [progress]);
  return missed;
}
