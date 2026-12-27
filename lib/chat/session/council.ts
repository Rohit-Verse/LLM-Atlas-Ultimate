/**
 * One question to several models, and one answer from what they say.
 *
 * Each answers by itself, without tools and without knowing of the others.
 * What they wrote stays with the reply, so anybody can see who said what; the
 * answer itself is written from it by the model of the chat.
 */
import type { WireEvent } from "@/lib/agent-core/loop";
import { getModelById } from "@/lib/catalog";
import { agentGradeFreeModels, isAutoFreeModel } from "@/lib/catalog/agent-tier";
import type { RouteEnv } from "@/lib/catalog/availability";
import type { CouncilAnswer } from "@/lib/chat/types";

export const SEATS = 3;
/** Nothing by then, and another is asked in its place. */
const FIRST_WORD = 40_000;
/** When the others are done, the last one gets this long. */
const LAST_ONE = 30_000;
const LONGEST = 180_000;
const MOST_CHARS = 14_000;

/**
 * Who is asked, and who stands by. The model of the chat has the first seat;
 * the others are free, whatever that one costs, and from other makers, since
 * two models of one house make the same mistakes.
 */
export function pickCouncil(modelId: string, env: RouteEnv, seats = SEATS): { seats: string[]; reserves: string[] } {
  const free = agentGradeFreeModels(env, 12).filter((m) => m.id !== modelId);
  const chosen: string[] = isAutoFreeModel(modelId) ? [] : [modelId];
  const makers = new Set(chosen.map((id) => getModelById(id)?.provider));
  for (const fresh of [true, false]) {
    for (const m of free) {
      if (chosen.length >= seats) break;
      if (chosen.includes(m.id) || (fresh && makers.has(m.provider))) continue;
      chosen.push(m.id);
      makers.add(m.provider);
    }
  }
  return { seats: chosen, reserves: free.map((m) => m.id).filter((id) => !chosen.includes(id)) };
}

export interface CouncilRun {
  seats: readonly string[];
  reserves: readonly string[];
  ask: (modelId: string, signal: AbortSignal) => Promise<AsyncIterable<WireEvent>>;
  onChange: (answers: CouncilAnswer[]) => void;
  signal: AbortSignal;
  /** For tests. */
  waits?: { firstWord?: number; lastOne?: number };
}

/** Everybody's answer. Never throws: who has none is marked, and the others count. */
export async function hearCouncil({ seats, reserves, ask, onChange, signal, waits }: CouncilRun): Promise<CouncilAnswer[]> {
  const answers: CouncilAnswer[] = seats.map((model) => ({ model, text: "", state: "writing" }));
  const spare = [...reserves];
  const all = new AbortController();
  const stop = () => all.abort();
  signal.addEventListener("abort", stop, { once: true });
  const longest = setTimeout(stop, LONGEST);
  let last: ReturnType<typeof setTimeout> | undefined;
  const tell = () => onChange(answers.map((a) => ({ ...a })));

  const hear = async (i: number): Promise<void> => {
    for (let tries = 0; tries < 3 && !all.signal.aborted; tries++) {
      const one = new AbortController();
      const off = () => one.abort();
      all.signal.addEventListener("abort", off, { once: true });
      const silent = setTimeout(off, waits?.firstWord ?? FIRST_WORD);
      let failed = false;
      answers[i] = { ...answers[i], text: "" };
      try {
        for await (const ev of await ask(answers[i].model, one.signal)) {
          if (ev.type === "delta" && ev.text) {
            clearTimeout(silent);
            answers[i].text += ev.text;
            tell();
          } else if (ev.type === "reasoning") {
            // It thinks, so it is there.
            clearTimeout(silent);
          } else if (ev.type === "error") {
            failed = true;
            break;
          }
          if (one.signal.aborted) break;
        }
      } catch {
        failed = true;
      }
      clearTimeout(silent);
      all.signal.removeEventListener("abort", off);
      // One that was cut off in the middle has still said something.
      if (answers[i].text.trim().length > (failed || one.signal.aborted ? 200 : 0)) {
        answers[i].state = "done";
        return tell();
      }
      const next = spare.shift();
      if (!next || all.signal.aborted) break;
      answers[i] = { model: next, text: "", state: "writing" };
      tell();
    }
    answers[i].state = "failed";
    tell();
  };

  tell();
  await Promise.all(
    seats.map((_, i) =>
      hear(i).then(() => {
        const writing = answers.filter((a) => a.state === "writing").length;
        if (writing === 1 && answers.filter((a) => a.state === "done").length > 1) last ??= setTimeout(stop, waits?.lastOne ?? LAST_ONE);
      }),
    ),
  );
  clearTimeout(longest);
  clearTimeout(last);
  signal.removeEventListener("abort", stop);
  return answers;
}

export const heard = (answers: readonly CouncilAnswer[]): CouncilAnswer[] => answers.filter((a) => a.state === "done" && a.text.trim());

/** What the model that writes the answer is sent. Never shown. */
export function councilPrompt(answers: readonly CouncilAnswer[], nameOf: (id: string) => string): string {
  const said = heard(answers).map((a) => `### ${nameOf(a.model)}\n${a.text.trim().slice(0, MOST_CHARS)}`);
  return (
    `${said.length} models have each answered my last message by themselves. Their answers are below. Write one answer to my message from them, better than any one of them.\n` +
    "- Answer me directly. Do not tell me how it came about, and do not go through the answers one after another.\n" +
    "- Keep what is right, whoever said it. What only one of them says may be the best of it, or a mistake: judge it, do not count votes.\n" +
    "- Add nothing that none of them says unless you are sure of it.\n" +
    '- Only where they contradict each other on something that matters, end with the heading "Where they differ" and a short line for each point: who says what, by name, and what you go by.\n\n' +
    said.join("\n\n")
  );
}
