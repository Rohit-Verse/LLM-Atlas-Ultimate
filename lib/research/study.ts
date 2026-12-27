/**
 * Research for one answer in Chat: what there is to find out, agreed with the
 * person; then searching and reading until each of those questions has its
 * answer, or the limits are reached.
 *
 * A search result is two lines that somebody chose for a list. What an answer
 * is built on here is the page itself: the parts of it that are about the
 * question. Compare still goes by the results alone (`run.ts`), because there
 * one search serves several models at once.
 *
 * Everything it needs is handed in, so all of it runs in a test.
 */
import { fanOut } from "@/lib/engine/orchestrator";
import type { StudyLog, StudyStep, WebSource } from "@/lib/chat/types";
import { searchFiles } from "@/lib/projects/search";
import { firstRoundQueries, keywords } from "./planner";
import { canonicalUrl } from "./providers";

export const STUDY_LIMITS = { questions: 6, rounds: 3, searches: 14, pages: 16, sources: 24, ms: 150_000 } as const;
const AT_ONCE = 3;
const PAGES_PER_QUESTION = 2;
/** Of one page, as much as is about the question. */
const PASSAGE = 1_800;

export interface Decision {
  approved: boolean;
  plan?: string;
  feedback?: string;
}

export interface StudyPorts {
  /** One short answer from a model. Empty when it has none. */
  ask: (system: string, prompt: string) => Promise<string>;
  /** Shows the plan, and waits. */
  approve: (plan: string) => Promise<Decision>;
  search: (query: string) => Promise<{ sources: WebSource[]; error?: string }>;
  read: (url: string) => Promise<{ title: string; content: string } | { error: string }>;
  onProgress?: (log: StudyLog) => void;
  signal: AbortSignal;
  now?: () => number;
}

interface Question {
  text: string;
  /** What to type into a search for it. */
  search: string;
}

/** What came of it. Null when the person did not want it, or stopped it. */
export interface Study {
  sources: WebSource[];
  log: StudyLog;
}

// ── The plan ────────────────────────────────────────────────────────────────

const PLANNER = (today: string) =>
  `You plan research on the web. ${today} Break the request into 3 to ${STUDY_LIMITS.questions} questions that together answer it: ` +
  "different from one another, concrete, the most important first. One of them asks what speaks against the obvious answer, where there is one. " +
  "Write one line for each and nothing else, in the language of the request: the question, then |, then the words to type into a search engine.";

const LINE = /^\s*(?:\d+[.)]|[-*•])?\s*(.+?)\s*$/;

/** "The question | the search words", one to a line. What is no such line is left out. */
export function questionsIn(raw: string): Question[] {
  const out: Question[] = [];
  for (const line of raw.replace(/<think>[\s\S]*?<\/think>/g, "").split(/\r?\n/)) {
    const [text, search] = (LINE.exec(line)?.[1] ?? "").split("|").map((t) => t.replace(/\*\*/g, "").trim());
    if (!text || text.length > 240 || text.endsWith(":") || (!search && !/[?？]$/.test(text))) continue;
    if (out.some((q) => q.text.toLowerCase() === text.toLowerCase())) continue;
    out.push({ text, search: (search || text).replace(/^["“]|["”]$/g, "").slice(0, 200) });
  }
  return out.slice(0, STUDY_LIMITS.questions);
}

const byRule = (question: string): Question[] => firstRoundQueries(question).map((q) => ({ text: q.rationale === "The question as asked" ? q.query : `${q.rationale}: ${keywords(question).slice(0, 6).join(" ") || question}`, search: q.query }));

export const planText = (questions: readonly { text: string }[]): string => `What I will find out\n\n${questions.map((q, i) => `${i + 1}. ${q.text}`).join("\n")}\n\nI read the best pages on each, and write it up with numbered sources.`;

/** The plan as the person left it. A question they did not touch keeps its search words. */
export function questionsOf(plan: string, before: readonly Question[]): Question[] {
  const lines = [...plan.matchAll(/^\s*(?:\d+[.)]|[-*•])\s+(.+?)\s*$/gm)].map((m) => m[1]);
  return lines.slice(0, 10).map((text) => before.find((q) => q.text === text) ?? { text, search: text });
}

// ── What is still missing ───────────────────────────────────────────────────

const CHECKER =
  "You check research before it is written up. You get questions and the notes found on each. For every question whose notes do not answer it, write one line: " +
  "its number, then |, then other words to type into a search engine. If the notes answer all of them, write DONE. Write nothing else.";

export function gapsIn(raw: string, questions: number): { question: number; search: string }[] {
  const out: { question: number; search: string }[] = [];
  for (const m of raw.replace(/<think>[\s\S]*?<\/think>/g, "").matchAll(/^\W*(\d+)\s*[|:.)]\s*(.{3,200}?)\s*$/gm)) {
    const question = Number(m[1]) - 1;
    if (question >= 0 && question < questions && !out.some((g) => g.question === question)) out.push({ question, search: m[2].replace(/^["“|\s]+|["”]$/g, "") });
  }
  return out;
}

// ── The work ────────────────────────────────────────────────────────────────

export async function study(request: string, talk: string, today: string, ports: StudyPorts): Promise<Study | null> {
  const { signal } = ports;
  const now = ports.now ?? Date.now;
  const steps: StudyStep[] = [];
  let questions: Question[] = [];
  const log = (): StudyLog => ({ questions: questions.map((q) => q.text), steps: [...steps] });
  const tell = () => ports.onProgress?.(log());

  const about = `${talk ? `The conversation so far:\n${talk}\n\n` : ""}The request:\n${request}`;
  questions = questionsIn(await ports.ask(PLANNER(today), about));
  if (questions.length < 2) questions = byRule(request);
  for (let again = 0; ; again++) {
    if (signal.aborted) return null;
    const plan = planText(questions);
    const { approved, plan: left, feedback } = await ports.approve(plan);
    if (signal.aborted) return null;
    if (approved) {
      const changed = left ? questionsOf(left, questions) : [];
      if (changed.length) questions = changed;
      if (feedback) questions = [...questions, { text: feedback, search: feedback.slice(0, 200) }];
      break;
    }
    if (!feedback || again >= 5) return null;
    const better = questionsIn(await ports.ask(PLANNER(today), `${about}\n\nYour plan was:\n${questions.map((q, i) => `${i + 1}. ${q.text}`).join("\n")}\n\nThe person wants it changed: ${feedback}`));
    // Without a model to change it, what they said is one more thing to find out.
    questions = better.length ? better : [...questions, { text: feedback, search: feedback.slice(0, 200) }];
  }
  tell();

  const started = now();
  const over = () => signal.aborted || now() - started > STUDY_LIMITS.ms;
  /** By address. What was found on it, for each question it says something about. */
  const pages = new Map<string, WebSource & { read: boolean; /** It says something about a question. */ says?: boolean }>();
  const notes = new Map<number, Set<string>>(questions.map((_, i) => [i, new Set<string>()]));
  const searched = new Set<string>();
  let searches = 0;
  let reads = 0;

  const look = async (index: number, words: string) => {
    if (over() || searches >= STUDY_LIMITS.searches || searched.has(words.toLowerCase())) return;
    searched.add(words.toLowerCase());
    searches++;
    const step: StudyStep = { kind: "search", what: words, state: "doing" };
    steps.push(step);
    tell();
    const found = await ports.search(words).catch((e: Error) => ({ sources: [] as WebSource[], error: e.message }));
    step.state = found.sources.length ? "done" : "failed";
    step.found = found.sources.map((s) => ({ title: s.title, url: s.url }));
    if (found.error && !found.sources.length) step.why = found.error;
    tell();

    const fresh = found.sources.filter((s) => !pages.has(canonicalUrl(s.url)));
    for (const s of found.sources) {
      const key = canonicalUrl(s.url);
      if (!pages.has(key) && pages.size < STUDY_LIMITS.sources) pages.set(key, { ...s, read: false });
      if (pages.has(key)) notes.get(index)!.add(key);
    }
    // From different places first: two pages of one site say one thing.
    const first = fresh.filter((s, i) => fresh.findIndex((o) => hostOf(o.url) === hostOf(s.url)) === i);
    const best = [...first, ...fresh.filter((s) => !first.includes(s))];
    let good = 0;
    for (const s of best) {
      if (good >= PAGES_PER_QUESTION || over() || reads >= STUDY_LIMITS.pages) break;
      const kept = pages.get(canonicalUrl(s.url));
      if (!kept || kept.read) continue;
      kept.read = true;
      reads++;
      const open: StudyStep = { kind: "read", what: s.url, title: s.title, state: "doing" };
      steps.push(open);
      tell();
      const page = await ports.read(s.url).catch(() => ({ error: "It could not be read." }));
      const said = "error" in page ? [] : searchFiles([{ name: "", text: page.content }], `${questions[index].text} ${words}`, 3);
      open.state = "error" in page ? "failed" : "done";
      if ("error" in page) open.why = page.error;
      tell();
      if (!said.length) continue;
      good++;
      kept.says = true;
      kept.title = kept.title || ("title" in page ? page.title : "") || s.url;
      kept.snippet = said
        .sort((a, b) => a.line - b.line)
        .map((p) => p.text.trim())
        .join("\n…\n")
        .slice(0, PASSAGE);
    }
  };

  let todo = questions.map((q, i) => ({ question: i, search: q.search }));
  for (let round = 0; round < STUDY_LIMITS.rounds && todo.length && !over(); round++) {
    await fanOut(todo.map((t) => ({ id: `${round}:${t.question}`, run: () => look(t.question, t.search) })), AT_ONCE, signal);
    if (over() || round === STUDY_LIMITS.rounds - 1 || searches >= STUDY_LIMITS.searches) break;
    const checking: StudyStep = { kind: "check", what: "", state: "doing" };
    steps.push(checking);
    tell();
    const said = await ports.ask(
      CHECKER,
      `${today}\n\n${questions.map((q, i) => `Question ${i + 1}: ${q.text}\n${[...notes.get(i)!].map((k) => pages.get(k)!).filter((p) => p.says).slice(0, 4).map((p) => `- ${p.title}: ${p.snippet.replace(/\s+/g, " ").slice(0, 500)}`).join("\n") || "(nothing found)"}`).join("\n\n")}`,
    );
    // With no word from the model, what found no page at all is asked once more in other words.
    todo = said ? gapsIn(said, questions.length) : questions.flatMap((q, i) => ([...notes.get(i)!].some((k) => pages.get(k)!.says) || round ? [] : [{ question: i, search: q.text }]));
    checking.state = "done";
    checking.gaps = todo.map((t) => questions[t.question].text);
    tell();
  }
  if (signal.aborted) return null;
  tell();
  // What says something comes first, in the order of the questions.
  const order = [...new Set(questions.flatMap((_, i) => [...notes.get(i)!]))];
  const sources = order.map((k) => pages.get(k)!).sort((a, b) => Number(!!b.says) - Number(!!a.says));
  return { sources: sources.map(({ title, url, snippet }) => ({ title, url, snippet })), log: log() };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The questions, and how far each is: by the last look at what is missing, until all of it is done. */
export function studied(log: StudyLog, done: boolean): { text: string; state: "doing" | "done" }[] {
  const checked = log.steps.findLast((s) => s.kind === "check" && s.state === "done");
  return log.questions.map((text) => ({ text, state: done || (checked && !checked.gaps?.includes(text)) ? "done" : "doing" }));
}

/** For the model that writes it up. */
export const writeUp = (questions: readonly string[]): string =>
  "The person asked for research. It was done for you: the search results below hold what the best pages say. Write it up now, from them.\n" +
  `It set out to answer:\n${questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n` +
  "Begin with the answer in two or three sentences. Then take the questions one after another, each under a short heading of its own, with what was found, the figures and their dates. " +
  "Put the number of the source behind every statement that comes from one, like [2]. Where sources disagree, say who says what. " +
  "Say plainly what was not found or rests on one source. Nothing from memory without saying so. Do not list the sources at the end: they are shown under your answer.";
