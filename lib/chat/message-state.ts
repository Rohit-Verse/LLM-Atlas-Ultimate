/**
 * What asking again in prose amounted to.
 *
 * It is done after a build failed to get its file out through a tool call, on a
 * message already marked as an error. Three endings, and only one is still a
 * failure:
 *
 *  - files came out of the answer: the build worked;
 *  - text arrived but no file did: the answer is real and is shown as one, with
 *    a note that says so;
 *  - nothing came back: the original error stands, and stands alone.
 */
export type RecoveryOutcome = "files" | "text-only" | "nothing";

export function recoveryOutcome(input: { text: string; files: number }): RecoveryOutcome {
  if (input.files > 0) return "files";
  return input.text.trim() ? "text-only" : "nothing";
}

/** What to say about it, or null when there is nothing to say. */
export function recoveryNote(outcome: RecoveryOutcome): string | null {
  if (outcome === "files") return "The first try did not produce a file, so it was asked again without tools.";
  if (outcome === "text-only") return "Asked again without tools. The answer has no file in it.";
  return null;
}
