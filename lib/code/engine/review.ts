/**
 * After the agent's turn: what changed, whether it works, and a second look.
 *
 *  - `netChanges` collapses a turn's change records to one before/after per
 *    file, so a file edited five times is reviewed once.
 *  - `unifiedDiff` renders them as a real diff, which is what the reviewer
 *    reads. The old reviewer was told "review the change" and handed nothing.
 *  - `verdictSummary` turns the check results into the line the report shows,
 *    including the explicit "unverified" when the project has no checks: an
 *    absent check is not a pass.
 *
 * Pure.
 */

import { diffLines } from "@/lib/diff";
import type { Verdict } from "@/lib/engine/types";
import type { ChangeRecord } from "../tools";

export interface NetChange {
  path: string;
  before: string | null;
  after: string | null;
}

export function netChanges(records: readonly ChangeRecord[]): NetChange[] {
  const first = new Map<string, ChangeRecord>();
  const last = new Map<string, ChangeRecord>();
  for (const r of [...records].sort((a, b) => a.ts - b.ts)) {
    if (!first.has(r.path)) first.set(r.path, r);
    last.set(r.path, r);
  }
  const out: NetChange[] = [];
  for (const [path, f] of first) {
    const after = last.get(path)!.after;
    if (f.before === after) continue;
    out.push({ path, before: f.before, after });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** A unified diff of one file, with `context` lines around each change. */
export function unifiedDiff(path: string, before: string | null, after: string | null, context = 3): string {
  const header = `--- ${before === null ? "/dev/null" : `a/${path}`}\n+++ ${after === null ? "/dev/null" : `b/${path}`}`;
  const lines = diffLines(before ?? "", after ?? "");
  const changed = lines.map((l) => l.type !== "ctx");
  const keep = lines.map((_, i) => {
    for (let d = -context; d <= context; d++) if (changed[i + d]) return true;
    return false;
  });
  const out: string[] = [header];
  let i = 0;
  while (i < lines.length) {
    if (!keep[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < lines.length && keep[i]) i++;
    const hunk = lines.slice(start, i);
    const oldStart = hunk.find((l) => l.oldNo != null)?.oldNo ?? 0;
    const newStart = hunk.find((l) => l.newNo != null)?.newNo ?? 0;
    const oldLen = hunk.filter((l) => l.type !== "add").length;
    const newLen = hunk.filter((l) => l.type !== "del").length;
    out.push(`@@ -${oldStart},${oldLen} +${newStart},${newLen} @@`);
    for (const l of hunk) out.push(`${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);
  }
  return out.join("\n");
}

/** The whole turn's diff, capped for a prompt. */
export function turnDiff(changes: readonly NetChange[], maxChars = 40_000): string {
  let out = "";
  for (const c of changes) {
    const d = unifiedDiff(c.path, c.before, c.after);
    if (out.length + d.length > maxChars) {
      out += `\n… (${changes.length - out.split("\n--- ").length} more files not shown)`;
      break;
    }
    out += (out ? "\n" : "") + d;
  }
  return out;
}

export type VerificationState = "passed" | "failed" | "unverified" | "skipped";

export function verificationState(verdicts: readonly Verdict[], ran: boolean): VerificationState {
  if (!ran) return "skipped";
  if (!verdicts.length) return "unverified";
  return verdicts.every((v) => v.pass) ? "passed" : "failed";
}

export const REVIEW_PROMPT = `You are a code reviewer with a fresh context. You are given the user's request and the diff that was made for it. You can read files in the project to check context, but you cannot change anything.

Check, in this order:
1. Does the change do what was asked? Anything missing or out of scope?
2. Bugs: wrong logic, unhandled cases, broken imports or calls, off-by-one, wrong types.
3. Tests weakened or deleted, errors swallowed, debug logging or dead code left behind.

Report only real problems, each with the file and line and why it matters. No style nitpicks, no praise.
End with exactly one line: "REVIEW: pass" if nothing needs fixing, or "REVIEW: concerns" if something does.`;

export function reviewRequest(goal: string, diff: string): string {
  return `## The user's request\n${goal.slice(0, 6_000)}\n\n## The diff\n\`\`\`diff\n${diff}\n\`\`\``;
}

/** "pass" or "concerns", from the reviewer's last line. Anything else counts as concerns. */
export function reviewOutcome(text: string): "pass" | "concerns" {
  const m = /REVIEW:\s*(pass|concerns)/i.exec(text.slice(-400));
  return m && m[1].toLowerCase() === "pass" ? "pass" : "concerns";
}
