"use client";

import * as React from "react";
import { toast } from "@/components/ui/toast";
import { useLearnStore } from "@/lib/store/learn-store";

/** Says what was just earned, once. */
export function Rewards() {
  const rewards = useLearnStore((s) => s.rewards);
  const clear = useLearnStore((s) => s.clearRewards);
  React.useEffect(() => {
    if (!rewards.length) return;
    // A lesson can bring a new level or finish a part: that is the news, not the points.
    const best = rewards.find((r) => r.kind === "level") ?? rewards.find((r) => r.kind === "track") ?? rewards.at(-1)!;
    const points = rewards.reduce((n, r) => n + r.xp, 0);
    toast(points ? `${best.label}, ${points} points` : best.label);
    clear();
  }, [rewards, clear]);
  return null;
}
