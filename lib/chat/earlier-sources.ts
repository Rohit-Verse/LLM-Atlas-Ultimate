/**
 * The sources of earlier answers, still citable in this one.
 *
 * Every answer counts its own sources from 1. Sent as they stand, "[2]" in three
 * earlier answers means three pages, and a follow-up question gets a mark that
 * leads to the wrong one. So their marks are given the numbers of this turn, and
 * the model is told what each stands for.
 *
 * Pure.
 */
import type { SourceBook } from "@/lib/agent-core/sources";
import { replaceCitations, withoutCitations } from "./citation-links";
import type { ChatMessage } from "./types";

/** The most sources of earlier answers that are told of, newest answers first. */
export const MOST_RECALLED = 40;

export function recallSources(history: readonly ChatMessage[], book: SourceBook): { history: ChatMessage[]; block: string } {
  const kept = new Set<string>();
  let room = MOST_RECALLED;
  for (const m of [...history].reverse()) {
    if (m.role !== "assistant" || !m.sources?.length) continue;
    room -= m.sources.length;
    if (room < 0) break;
    kept.add(m.id);
  }

  const told = new Map<number, string>();
  const out = history.map((m) => {
    const own = m.role === "assistant" ? m.sources : undefined;
    if (!own?.length) return m;
    if (!kept.has(m.id)) return { ...m, content: withoutCitations(m.content) };
    const content = replaceCitations(m.content, (ns) => {
      const real = ns.filter((n) => n >= 1 && n <= own.length);
      if (!real.length) return null;
      return real
        .map((n) => {
          const source = own[n - 1];
          const at = book.recall(source);
          told.set(at, `[${at}] ${source.title} — ${source.url}`);
          return `[${at}]`;
        })
        .join("");
    });
    return { ...m, content };
  });
  const lines = [...told].sort(([a], [b]) => a - b).map(([, line]) => line);
  return {
    history: out,
    block: lines.length ? `Sources of your earlier answers in this chat. Where you use one again, cite it by its number:\n${lines.join("\n")}` : "",
  };
}
