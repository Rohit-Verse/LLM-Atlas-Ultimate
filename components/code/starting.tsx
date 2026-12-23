"use client";

import { UserMessage } from "@/components/conversation/message";
import { Working } from "@/components/conversation/working";

/** A task that has been sent, until its own conversation takes over. */
export function Starting({ text }: { text: string }) {
  return (
    <div className="space-y-4">
      {text && <UserMessage text={text} />}
      <Working startedAt={null} label="Starting" />
    </div>
  );
}
