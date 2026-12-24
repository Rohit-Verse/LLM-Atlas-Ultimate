/**
 * An earlier reply as the model is told of it.
 *
 * Its answer alone left out what the next message may well be about: a plan the
 * person said yes to, and that the work was stopped before it was done. One
 * stopped before its first word even went out empty, which some providers
 * refuse. What it looked up and which files it wrote is told elsewhere, by the
 * list of sources and the list of files.
 *
 * Pure.
 */
import type { ChatMessage } from "./types";

const MOST_OF_A_PLAN = 4_000;

/** Somebody pressed Stop. */
export const BY_PERSON = "person";

/** The reply has no end: it was stopped, cut off, or ran out of room, rounds or money. */
export const isUnfinished = (m: Pick<ChatMessage, "error" | "cutShort" | "truncated" | "stopReason" | "stoppedBy" | "streamState">): boolean =>
  !!(m.error || m.cutShort || m.truncated || m.stopReason || m.stoppedBy || m.streamState === "streaming");

export function replyAsTold(m: ChatMessage): string {
  const end = m.handoff?.state === "working"
    ? "(This was handed over to Atlas Code, which is still working on it.)"
    : m.error
    ? "(This could not be answered.)"
    : m.stopReason === BY_PERSON
      ? "(The person stopped this reply here.)"
      : isUnfinished(m)
        ? "(This reply ended here, before it was finished.)"
        : "";
  return (
    [
      m.plan && `(The person said yes to this plan:\n${m.plan.trim().slice(0, MOST_OF_A_PLAN)})`,
      // What stands there is why there is no answer, which nobody said.
      m.error ? "" : m.content.trim(),
      end,
    ]
      .filter(Boolean)
      .join("\n\n") || "(Nothing was written.)"
  );
}
