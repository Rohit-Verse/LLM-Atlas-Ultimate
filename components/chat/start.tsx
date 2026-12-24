"use client";

/** A chat nothing has been said in yet. */

import * as React from "react";
import dynamic from "next/dynamic";
import { Suggestion } from "@/components/conversation/thread";
import { useSettingsStore } from "@/lib/store/settings-store";

// Under the message box and after it: the box is ready before the catalogue is ranked.
const Today = dynamic(() => import("@/components/chat/today"), { ssr: false });

const TITLE = "font-display text-3xl text-foreground sm:text-4xl";

function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  return hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";
}

export function Greeting({ temporary, copy }: { temporary: boolean; /** What was built came along from another chat. */ copy: boolean }) {
  const name = useSettingsStore((s) => s.displayName.trim());
  // Only the browser knows what time it is here, and what the person is called.
  const [hour, setHour] = React.useState<number | null>(null);
  React.useEffect(() => setHour(new Date().getHours()), []);
  if (temporary) {
    return (
      <>
        <h1 className={TITLE}>Temporary chat</h1>
        <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">Nothing here is saved or remembered. It is gone when you leave it.</p>
      </>
    );
  }
  if (copy) return <h1 className={TITLE}>What should change?</h1>;
  return <h1 className={TITLE}>{hour === null ? "\u00a0" : name ? `${greeting(hour)}, ${name}` : greeting(hour)}</h1>;
}

/** Each shows something else Atlas can do: live numbers, an app, a drawing, the web, a sum. */
const IDEAS = [
  "Which open model is best under $1?",
  "Build a tip calculator",
  "How does attention work? Show me",
  "What is new in AI today?",
  "What would a support bot cost me?",
];

export function Ideas({ onPick, temporary }: { onPick: (text: string) => void; temporary: boolean }) {
  if (temporary) return null;
  return (
    <>
      <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-2">
        {IDEAS.map((i) => (
          <Suggestion key={i} onClick={() => onPick(i)}>
            {i}
          </Suggestion>
        ))}
      </div>
      <Today />
    </>
  );
}
