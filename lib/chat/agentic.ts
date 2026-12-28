/**
 * Is this a build?
 *
 * A build gets files that can be written in parts, a checklist that is kept,
 * more rounds and a longer answer. That used to wait behind a switch, so the
 * ordinary experience of asking Atlas to build something was a few rounds, no
 * files and an apology. The switch was correct and nobody found it. So it is
 * noticed, and it needs no announcement: what it may spend is capped, and what
 * it has spent is shown while it works.
 *
 * Deliberately lexical rather than a model call. A classifier round trip would
 * cost a request and several seconds on every message, to answer a question that
 * the shape of the sentence already answers — and it would have to happen before
 * the user sees any response at all, which is the worst possible place to add
 * latency.
 *
 * Pure and tested. The weights are the whole design, so they live somewhere they
 * can be argued with.
 */

import { makesIndian, MODELS_INDIAN } from "@/lib/language/topics";
import { commentIn } from "@/lib/workbench/context";
import { isUnfinished } from "./told";
import type { ChatMessage } from "./types";

export type AgenticMode = "off" | "auto" | "always";

export interface BuildSignal {
  /** 0–1ish. Above `BUILD_THRESHOLD` is a build. */
  score: number;
  /** Which rules fired, in the order they were checked. For the UI and for tests. */
  reasons: string[];
  verdict: "chat" | "build";
}

export interface BuildIntentInput {
  text: string;
  attachments?: { kind: string; name: string }[];
  /** Files this conversation already has. */
  workspaceFileCount?: number;
}

export const BUILD_THRESHOLD = 0.5;

const BUILD_VERBS =
  "build|create|make|implement|write|generate|scaffold|develop|design|code|port|migrate|refactor|rewrite|convert|assemble|produce|set\\s+up|put\\s+together";

/**
 * A build verb *heading a clause* — an instruction, not a mention.
 *
 * Position is what separates "Build me a dashboard" from "How would you build a
 * dashboard?", and it is the only thing that separates them: the words are
 * identical. So the verb must open the message, follow sentence punctuation or a
 * comma, or follow one of the few phrasings English uses to hand over an
 * instruction ("…to build", "please build", "can you build").
 *
 * "you build" is deliberately absent. That is the shape of a question about
 * building, and treating it as an instruction turned every architecture question
 * into a twenty-round build.
 */
const BUILD_INSTRUCTION = new RegExp(
  `(?:^|[.!?;:\\n]\\s*|,\\s*|\\bto\\s+|\\bthen\\s+|\\bplease\\s+|\\bcan\\s+you\\s+|\\bcould\\s+you\\s+)(?:${BUILD_VERBS})\\b`,
  "i",
);

/** The thing being produced. A verb without one of these is usually not a build. */
const DELIVERABLE =
  /\b(app|application|site|website|page|landing|dashboard|component|widget|script|tool|utility|library|game|api|endpoint|cli|bot|extension|plugin|report|brief|spec|deck|slides|presentation|spreadsheet|sheet|workbook|document|readme|blog|newsletter|form|prototype|mockup|clone|tracker|calculator|planner|editor|viewer|simulator|visuali[sz]ation|chart|diagram|test\s+suite|pipeline|scraper|parser)s?\b/i;

/** Several things, or one thing described as complete. */
const MULTIPLICITY =
  /\b(end[\s-]to[\s-]end|and\s+then|after\s+that|step\s+by\s+step|full[ly]?|complete(ly)?|production[\s-]ready|from\s+scratch|entire|whole|multi[\s-]?(file|page|step)|as\s+well\s+as|plus\s+a)\b|^\s*\d+[.)]\s|\n\s*\d+[.)]\s|\n\s*[-*]\s/im;

/** Concrete technology or a literal filename. */
const CONCRETE =
  /\.(tsx?|jsx?|py|rb|go|rs|java|css|html?|md|json|ya?ml|sql|sh|csv|xlsx?|docx?|pdf)\b|\b(react|next\.?js|vue|svelte|tailwind|typescript|javascript|python|node|express|fastapi|django|flask|postgres|sqlite|d3|three\.?js|recharts|pandas|numpy|matplotlib|pytest|vitest|jest|package\.json|dockerfile|tsconfig)\b/i;

/** A question about the world, not an instruction to produce something. */
const QUESTION_SHAPED =
  /^\s*(what|why|who|when|where|which|how\s+(do|does|did|can|could|would|should|is|are)|is|are|was|were|do|does|did|can|could|would|should|explain|describe|summari[sz]e|compare|translate|define|tell\s+me\s+about)\b/i;

/**
 * How much each signal is worth.
 *
 * Exported so a test can assert the arithmetic rather than re-derive it, and so
 * the one weight that matters most is visible at a glance: a conversation that
 * already has a build clears the threshold on its own.
 */
export const WEIGHTS = {
  /**
   * The single most important rule here.
   *
   * A conversation that has already produced files is still building, and the
   * follow-up almost never restates it — "now make the header blue" scores
   * nothing on every other signal. Without this, build mode applied to turn one
   * and silently dropped on turn two, which is the most common real failure and
   * the one users describe as "it forgot what it was doing".
   */
  hasBuild: 0.55,
  /**
   * An instruction plus a thing to produce is a build on its own, and the two
   * weights are set so that it clears the threshold with nothing else. "Build me
   * an expense tracker" needs no further evidence, and demanding some was why
   * the plainest possible build request used to be classified as chat.
   */
  buildInstruction: 0.3,
  deliverable: 0.25,
  multiplicity: 0.2,
  concrete: 0.15,
  /** A data file attached is usually "do something with this", not "read this". */
  dataAttachment: 0.15,
  questionShaped: -0.4,
  terse: -0.2,
} as const;

/** "Go on", in whatever words. */
const GO_ON =
  /^(?:(?:ok(?:ay)?|yes|yep|yeah|sure|please|great|good|perfect|all? ?right|now|and|then)[,.!]* +)*(?:continue|carry on|go (?:on|ahead|for it)|keep going|proceed|start|begin|resume|finish(?: it)?|(?:try )?(?:it )?again|retry|(?:do|build|make|write) (?:it|that|so|them)|yes|yep|ok(?:ay)?|sure|next)\b[^?]{0,60}$/i;
/** Another subject, whatever came before. */
const ABOUT_ELSE = /^(?:please )?(?:tell|explain|show|give|find|search|look (?:up|for)|thanks?|thank you|never ?mind|forget|cancel|stop|hi|hello|hey)\b/i;
/** The reply ends by asking something back. */
const ASKS_BACK = /\?[\s*_"')]*$/;

/**
 * What a turn is asked for: the last message, and in front of it the request it
 * goes on with. "Make it blue" after Stop is still about the site, "yes, go
 * ahead" about what was proposed, and an answer to what was asked back about
 * what it was asked for. Taken alone, none of them says that something is to be
 * made, and the turn went without what it takes to make it.
 */
export function askedFor(path: readonly ChatMessage[]): string {
  const at = path.findLastIndex((m) => m.role === "user");
  // Comments on lines of a file ask for something as much as the message does.
  const comments = path[at]?.attachments?.flatMap((a) => (a.pointed === "comment" ? [commentIn(a.text ?? "")] : [])) ?? [];
  let text = [path[at]?.content ?? "", ...comments].filter(Boolean).join("\n");
  const said = text.trim();
  if ((QUESTION_SHAPED.test(said) || ABOUT_ELSE.test(said)) && !BUILD_INSTRUCTION.test(said)) return text;
  let goesOn = GO_ON.test(said);
  for (let i = at; i >= 2; i -= 2) {
    const reply = path[i - 1];
    const request = path[i - 2];
    if (reply.role !== "assistant" || request.role !== "user") break;
    if (!goesOn && (reply.error || !(isUnfinished(reply) || ASKS_BACK.test(reply.content)))) break;
    text = `${request.content}\n\n${text}`;
    goesOn = false;
  }
  return text;
}

export function detectBuildIntent(input: BuildIntentInput): BuildSignal {
  const text = input.text ?? "";
  const trimmed = text.trim();
  const reasons: string[] = [];
  let score = 0;

  const add = (weight: number, reason: string) => {
    score += weight;
    reasons.push(reason);
  };

  const hasBuild = (input.workspaceFileCount ?? 0) > 0;
  if (hasBuild) add(WEIGHTS.hasBuild, "conversation already has a build");

  const inIndian = makesIndian(trimmed);
  const instruction = inIndian || BUILD_INSTRUCTION.test(trimmed);
  const deliverable = inIndian || DELIVERABLE.test(trimmed);
  if (instruction) add(WEIGHTS.buildInstruction, "build instruction");
  if (deliverable) add(WEIGHTS.deliverable, "deliverable noun");
  if (MULTIPLICITY.test(trimmed)) add(WEIGHTS.multiplicity, "multi-step or complete");
  if (CONCRETE.test(trimmed)) add(WEIGHTS.concrete, "names a technology or file");

  if (
    input.attachments?.some((a) => a.kind === "csv" || a.kind === "xlsx" || a.kind === "code")
  ) {
    add(WEIGHTS.dataAttachment, "data or code attached");
  }

  // A question that also issues an instruction is not penalised: "What would a
  // good README look like? Write one." is a build. A question that only mentions
  // building — "How would you build a rate limiter?" — is not, and the clause
  // position in `BUILD_INSTRUCTION` is what tells the two apart.
  if (QUESTION_SHAPED.test(trimmed) && !instruction) {
    add(WEIGHTS.questionShaped, "question-shaped");
  }

  // Brevity means something different once a build exists. "add a footer" is a
  // follow-up instruction, not small talk, and penalising it is how build mode
  // used to apply on turn one and silently drop on turn two.
  if (!hasBuild && trimmed.length < 40 && !deliverable) {
    add(WEIGHTS.terse, "short with no deliverable");
  }

  return {
    score,
    reasons,
    verdict: score >= BUILD_THRESHOLD ? "build" : "chat",
  };
}

/** This many lines or words of wishes is more than one sitting. */
const MANY_WORDS = 90;

/** Whether making this has so many parts that a list of them helps. For a page or two it is only another thing to keep. */
export const takesSteps = (text: string): boolean =>
  MULTIPLICITY.test(text) || /\b((several|many|multiple|all) (pages|files|screens|sections|components)|(app|site|project) with\b.*,.*,.*(,|\band\b))/i.test(text) || text.trim().split(/\s+/).length > MANY_WORDS;

/** Kinds of things, which say nothing about what this one is for. */
const GENERIC =
  /\b(web ?apps?|apps?|applications?|web ?sites?|sites?|web ?pages?|pages?|landing|dashboards?|tools?|programs?|software|projects?|games?|things?|something|anything|stuff|documents?|reports?|presentations?|decks?|slides?|spreadsheets?|sheets?|files?|scripts?|components?|ui|interfaces?|prototypes?|mock-?ups?)\b/gi;
const AROUND_IT =
  /\b(me|us|my|our|i|we|a|an|the|some|one|new|nice|cool|good|great|simple|small|quick|little|beautiful|modern|please|can|could|would|you|want|need|like|to|for|of|and|it|up|out|set|put|together|help|with|hi|hey|hello|thanks)\b/gi;

/**
 * Whether a wish leaves open what the thing is about, as "make me a website"
 * does. Only then is a question worth the wait. Given the choice, a model asks
 * whether the page should be light or dark instead of making it.
 */
export const leavesOpen = (text: string): boolean =>
  !/[\p{L}\p{N}]{2,}/u.test(text.replace(new RegExp(`\\b(${BUILD_VERBS})\\b`, "gi"), " ").replace(GENERIC, " ").replace(AROUND_IT, " "));

/**
 * Whether looking at the page itself helps with this: something in it does not
 * work, or it is to be tried. To make a title blue nobody has to press anything,
 * and a small model given a browser opens it every time.
 */
export const wantsLook = (text: string): boolean =>
  /\b(works?|working|broken|bugs?|errors?|wrong|fix(es|ed|ing)?|tests?|testing|tr(y|ies) (it|this|them|every|all|out)|check(s|ed)?|verify|click(s|ed|ing)?|press(es|ed|ing)?|doesn'?t|does not|isn'?t|is not|can'?t|cannot|won'?t|nothing happens|stuck|crash(es|ed)?|blank|consoles?|open (it|the)|looks? (at|off|wrong|bad)|unreadable|overlap(s|ping)?|responsive|(on|for) (a |my )?(phone|mobile|tablet))\b/i.test(text);

const COMPUTED =
  /\b(excel|xlsx?|csv|tsv|(spread|google )sheets?|workbooks?|pdfs?|docx?|word (document|file)s?|pptx?|power\s?point|python|pandas|numpy|matplotlib|data\s?sets?|(my|the|this|these|attached) (data|logs?|numbers|figures)|statistics|average|median|calculat(e|es|ing|ions?)|comput(e|es|ing|ations?)|analy[sz](e|es|ing|is)|histogram|regression|simulat(e|es|ing|ions?))\b/i;
const DATA_FILE = /\.(csv|tsv|xlsx?|parquet|docx?|pptx?|pdf)$/i;

/**
 * Whether making this takes Python: something has to be computed, or it comes
 * out as a file that is not text. For a page it only stands in the way. With it
 * at hand a model writes the page inside a program, where nobody sees it grow.
 */
export const wantsPython = (text: string, files: readonly string[] = []): boolean => COMPUTED.test(text) || files.some((f) => DATA_FILE.test(f));

const MODEL_TALK =
  /\b(ai|llms?|slms?|(ai|language|open|free|reasoning|vision|chat|foundation|frontier) models?|which models?|models|gpt|chatgpt|claude|gemini|gemma|llama|qwen|kimi|deepseek|mistral|nemotron|glm|grok|open ?ai|anthropic|nvidia|moonshot|hugging ?face|tokens?|benchmarks?|leaderboard|context window|atlas)\b/i;

/**
 * Whether it has to do with models, their prices or their news. Where something
 * else is being made, Atlas's own data is of no use, and a tool that is of no
 * use is one more to get lost in.
 */
export const aboutModels = (...texts: readonly string[]): boolean => texts.some((t) => MODEL_TALK.test(t) || MODELS_INDIAN.test(t));

/** What the person set decides; left to Atlas, the message does. */
export const isBuild = (mode: AgenticMode, signal: BuildSignal): boolean => mode === "always" || (mode === "auto" && signal.verdict === "build");
