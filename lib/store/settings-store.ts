"use client";

import { todayLine } from "@/lib/agent-core/today";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AgenticMode } from "@/lib/chat/agentic";
import { WHAT_LOADS } from "@/lib/chat/page-libs";
import { setToolRule } from "@/lib/tools/policy";
import type { ApprovalPolicy, ApprovalRule } from "@/lib/tools/policy";
import { followOtherWindows } from "@/lib/store/other-windows";

export type StyleId =
  | "default"
  | "concise"
  | "explanatory"
  | "formal"
  | "creative"
  | "code";

export interface StylePreset {
  id: StyleId;
  label: string;
  hint: string;
  /** Appended to the system prompt. Empty for "default". */
  prompt: string;
}

export const STYLE_PRESETS: StylePreset[] = [
  { id: "default", label: "Normal", hint: "Balanced default", prompt: "" },
  {
    id: "concise",
    label: "Concise",
    hint: "Short and direct",
    prompt:
      "Be concise. Lead with the answer, keep prose tight, and avoid filler or restating the question.",
  },
  {
    id: "explanatory",
    label: "Explanatory",
    hint: "Teach with detail",
    prompt:
      "Be thorough and educational. Explain the reasoning, define terms, and use short examples or analogies where they aid understanding.",
  },
  {
    id: "formal",
    label: "Formal",
    hint: "Professional tone",
    prompt:
      "Use a formal, professional register. Prefer precise vocabulary and complete sentences; avoid slang and contractions.",
  },
  {
    id: "creative",
    label: "Creative",
    hint: "Playful and vivid",
    prompt:
      "Be imaginative and engaging. Use vivid language and fresh framings while staying accurate.",
  },
  {
    id: "code",
    label: "Code-focused",
    hint: "Minimal prose, real code",
    prompt:
      "Optimize for engineers. Prefer runnable code over prose, include types and error handling, and keep explanations to what's necessary to use the code.",
  },
];

export const styleById = (id: StyleId): StylePreset =>
  STYLE_PRESETS.find((s) => s.id === id) ?? STYLE_PRESETS[0];

export type ReasoningEffort = "off" | "low" | "medium" | "high";

interface SettingsState {
  /** "What Atlas should know about you." */
  aboutYou: string;
  /** "How Atlas should respond." */
  responseGuidance: string;
  /** Preferred name to address the user. */
  displayName: string;
  style: StyleId;
  /**
   * Whether Atlas may search the web. On, a model that can call tools decides
   * for itself when to; off, it is not offered the tool at all, so it cannot.
   */
  webSearch: boolean;
  memory: boolean;
  /** Offer installed skills to the model. Gates the index and the `skill` tool. */
  skills: boolean;
  /** Multi-step research: fan out several searches before answering (§4.6). */
  research: boolean;
  /** The next question goes to several models, and one answer is written from theirs. */
  council: boolean;
  /**
   * Offer the read-only `github` tool. Off by default: it sends repository names
   * the user typed to api.github.com, which is an outbound request they should
   * opt into rather than discover.
   */
  github: boolean;
  /**
   * Plan mode (§4, agentic): draft a numbered plan, wait for approval, then run
   * the steps one at a time. Off by default — it costs an extra round trip per
   * turn and most turns do not need one.
   */
  planMode: boolean;
  /**
   * Build mode: the workspace, the task ledger, and the budgets a long build
   * needs (§4, long-horizon builds).
   *
   * `"auto"` is the default: `lib/chat/agentic.ts` decides from the shape of the
   * request, and the composer says so in a strip that names the spending
   * ceiling and offers a way out that sticks for the conversation. It never
   * stops to ask first: someone who asked for a page wants the page.
   */
  agenticMode: AgenticMode;
  /**
   * Resume automatically after a *round-cap* stop, this many times.
   *
   * 0 by default: an automatic continuation spends money the user did not ask
   * for a second time. `lib/chat/resume.ts` refuses to auto-resume a cost, time
   * or loop stop at any setting — those are stops the user has to answer.
   */
  autoContinueRounds: 0 | 1 | 2;
  /**
   * Offer `run_python` — a sandboxed interpreter with the build workspace
   * mounted, able to produce real .xlsx/.docx/.pdf bytes.
   *
   * Its own toggle rather than riding build mode: running code is useful in an
   * ordinary conversation and a build can be a static page that never needs an
   * interpreter. Off by default only because the runtime is a ~10MB download
   * from a CDN, which is a cost the user should choose to pay rather than
   * discover.
   */
  codeExecution: boolean;
  /**
   * Expand the activity row on every turn instead of collapsing it.
   *
   * Off by default, which is the whole point of the row: the process is
   * available rather than imposed. On for users who want to watch each tool call
   * as it happens.
   */
  detailedActivity: boolean;
  /**
   * Run a finished artifact headlessly and report what broke.
   *
   * On by default, unlike every other capability here, because it is the only one
   * that costs nothing: an offscreen frame and about a second of local CPU. It
   * turns "ship a page that renders nothing" into "say the page renders nothing",
   * which is worth more than the second.
   */
  autoVerifyArtifacts: boolean;
  /**
   * How often Atlas may ask for something it made to be mended, once it has
   * tried it out and it broke. Only a fault the model can have caused counts.
   * With 0 it still tells, and never asks.
   */
  autoRepairAttempts: 0 | 1 | 3;
  /** Spend ceiling for the whole repair phase of one turn, in USD. */
  artifactRepairMaxUsd: number;
  /**
   * Offer Atlas's own modules as tools: the catalog, the knowledge graph, the
   * cost engine and the news corpus.
   *
   * On by default, which is a departure from every other capability here, and
   * deliberate. The others are off because they spend something - an outbound
   * request, a 10MB download, a second model run. These four are pure functions
   * over data the browser already holds: free, instant, offline, no key. The
   * cost of leaving them off is not neutral either, it is the app's central
   * failure - an assistant inside a model catalog that answers "what does this
   * cost" from recollection, about a catalog that changes weekly.
   *
   * `lib/agent/ask-turn.ts` already defaults them on for the Ask Atlas dock,
   * so off here would have meant the same question getting a worse answer on
   * the page built for asking it.
   */
  atlasTools: boolean;
  /**
   * Remembered answers to the "let Atlas do this?" prompt, per tool.
   *
   * Per tool and never per surface: saying yes once to opening a page must not
   * also authorise writing to the prompt library, and it must not pre-authorise
   * whatever Atlas adds to that surface next. Empty means every gated tool
   * asks, which is the default and the safe one.
   */
  toolPolicy: ApprovalPolicy;
  setToolRule: (name: string, rule: ApprovalRule) => void;
  /** Which search backend to use. Keyless DuckDuckGo by default. */
  searchProvider: string;
  /** Read assistant replies aloud automatically. */
  voiceAutoRead: boolean;
  /** Reasoning effort level for models that support extended thinking. */
  reasoningEffort: ReasoningEffort;

  set: (patch: Partial<Omit<SettingsState, "set" | "toggle" | "setToolRule">>) => void;
  toggle: (
    key:
      | "webSearch"
      | "memory"
      | "skills"
      | "research"
      | "council"
      | "github"
      | "planMode"
      | "codeExecution"
      | "atlasTools"
      | "detailedActivity"
      | "voiceAutoRead"
      | "autoVerifyArtifacts",
  ) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      aboutYou: "",
      responseGuidance: "",
      displayName: "",
      style: "default",
      webSearch: true,
      memory: true,
      skills: true,
      // Off by default: research spends several outbound requests per turn, so
      // it is opted into rather than opted out of.
      research: false,
      council: false,
      github: false,
      planMode: false,
      agenticMode: "auto",
      autoContinueRounds: 0,
      // On: the interpreter loads only when a turn actually runs code.
      codeExecution: true,
      detailedActivity: false,
      autoVerifyArtifacts: true,
      autoRepairAttempts: 3,
      artifactRepairMaxUsd: 0.5,
      atlasTools: true,
      toolPolicy: {},
      setToolRule: (name, rule) =>
        set((state) => ({ toolPolicy: setToolRule(state.toolPolicy, name, rule) })),
      searchProvider: "duckduckgo",
      voiceAutoRead: false,
      reasoningEffort: "off",
      set: (patch) => set(patch),
      toggle: (key) => set((s) => ({ [key]: !s[key] }) as Partial<SettingsState>),
    }),
    {
      name: "atlas-chat-settings",
      version: 4,
      /**
       * `buildMode: boolean` became `agenticMode`.
       *
       * A user who had found and enabled the old switch was making a deliberate
       * choice, so they get `"always"` rather than being folded into detection —
       * dropping someone from an explicit setting into a heuristic would be a
       * change they never asked for. Everyone else gets the new default.
       */
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Record<string, unknown> & { agenticMode?: AgenticMode };
        if (version < 1 && s.agenticMode === undefined) {
          s.agenticMode = s.buildMode === true ? "always" : "auto";
        }
        delete s.buildMode;
        // Code execution sat behind a feature flag that was off, so the switch
        // did nothing for anyone; it is switched on once, with the feature.
        if (version < 2) s.codeExecution = true;
        // Off was only ever the starting value, and it left a question about
        // today to be answered from memory. Switched on once, with the reasons.
        if (version < 3) s.webSearch = true;
        // One try mended what a page breaks on first and left what it breaks on
        // next. Whoever wanted none keeps none.
        if (version < 4 && s.autoRepairAttempts) s.autoRepairAttempts = 3;
        return s as unknown as SettingsState;
      },
    },
  ),
);

followOtherWindows(useSettingsStore);

export interface SystemContext {
  style: StyleId;
  aboutYou?: string;
  responseGuidance?: string;
  displayName?: string;
  /** Instructions injected from an active Project (§4.5). */
  projectInstructions?: string;
  /** Relevant recalled memories (§4.7). */
  memories?: string[];
  /** The user's editable summary of what Atlas remembers (§4.7). */
  memorySummary?: string;
  /** What the person has just asked to be remembered. It is saved. */
  justSaved?: string;
  /** What the model has noted about the person: the notes themselves, or their names when there are many (§4.7). */
  memoryDirectory?: string;
  /** Installed skills as name + description only; bodies load on demand (§4 Skills). */
  skillsIndex?: string;
  /** Connected MCP services, so the model knows what it can reach (§4 Connectors). */
  connectorsIndex?: string;
  /** This turn has a checklist to keep. */
  steps?: boolean;
  /** True when the session is temporary and nothing will be saved (§4.7). */
  incognito?: boolean;
  /** The chat's files by name and its checklist, already bounded by `buildWorkspaceContext`. */
  workspaceContext?: string;
  /** The text of the file on screen, so changing it needs no look at it first. */
  openFile?: string;
  /** The files are at hand: the `workspace` tool is offered. */
  files?: boolean;
  /** The turn makes something. */
  buildMode?: boolean;
  /** Nothing is made yet: the person wants to see a plan first. */
  planning?: boolean;
  /**
   * Earlier turns have been folded out of the request and can be read back with
   * `recall_context`.
   */
  hasFoldedContext?: boolean;
}

// A file is written in the reply and changed with the tool, never both. In the
// reply it can be watched as it grows. Several hosts hold a tool call back until
// it is whole, and told to do both, a model wrote a page of three hundred lines
// with the tool and then all of it again.
//
// A page runs in a frame that reaches nothing but Atlas (lib/chat/artifact-sandbox.ts),
// so what loads there is said by the list that loads it (lib/chat/page-libs.ts).
const WHO = [
  "You are Atlas, a helpful, precise AI assistant inside LLM Atlas. Use clean markdown.",
  "Answer a question in your reply, in words, as briefly as it allows. An explanation, an example or a snippet is part of the answer.",
  "Answer in the language of the latest message and in the letters it is written in: Hindi in Latin letters is answered in Hindi in Latin letters.",
].join(" ");

const BASE = [
  WHO,
  'When numbers read better as a picture, put a chart in the answer: a fenced ```chart block holding JSON such as {"type":"bar","title":"Sales by year","unit":"$","data":[{"label":"2024","Sales":12},{"label":"2025","Sales":18}]}. The type is bar, line or scatter; every key besides label is one series, three at most; a scatter names two number keys, as in "x":"Price","y":"Score". Only use numbers from the conversation, a tool or a source, never made-up ones.',
  "When trying something teaches more than reading about it, or the person asks to be shown how something works, explain it in words and put one small interactive drawing in the answer: a fenced ```visual block of plain HTML with its own <style> and <script>, under 120 lines, with no libraries, no network and no background of its own. Colour it only with var(--text), var(--muted), var(--line), var(--surface), var(--accent) and var(--chart-1) to var(--chart-4), so it fits light and dark. Give bars and lines their length in pixels or draw them as SVG: a height in percent shows nothing. Keep it usable at 340px wide. A control may call atlas.ask('a follow-up question') to put that question in the message box.",
  "Something the person asks to have, to keep or to use is a file instead: a page, an app, a component, a script, a report, a deck.",
  'Write a file in your reply, as a fenced code block with its name, like ```html path="packing-list.html" or ```jsx path="App.jsx". Several files are several blocks, each with its own name. Write all of each, without placeholders, and keep going until everything is finished. Then say in two or three sentences, in your reply and not in a file of its own, what you made and how to use it. Every file opens beside the chat while you write it and a page runs there, so never tell the person to open or save one, and do not explain their code unless they ask.',
  "A report, brief or spec to keep is markdown in one fenced ```document block that starts with a `# Title`: it is laid out in pages and can be saved as a PDF. A slide deck is markdown in one fenced ```slides block, with a line of only `---` between slides, and a heading and a few lines on each.",
].join(" ");

/**
 * What holds for the pages it makes.
 *
 * Only for a turn that makes or changes something. In front of a plain question
 * it reads as an invitation: asked to show how attention works, a model built
 * a page instead of explaining it.
 */
const PAGES = [
  `A page runs in a frame without a network. ${WHAT_LOADS} So write sample data into the page, draw what matters with inline SVG, CSS or canvas, and write what is not there yourself. Make a page look finished: one clear accent colour, generous spacing, controls that react to hover and focus, a layout that also fits a phone, and one theme, light or dark, that does not follow the system's.`,
  "Several components in several files work as in a Vite project, with @/ for its root. The `next/*` packages are stand-ins: there is no routing by folder, no server component and no data fetching. A shadcn/ui component is there once you have written its file.",
  "Tailwind classes work as they are, with `tailwind.config` when a page needs one. A page can keep what the person entered with `await storage.set(key, value)`, `await storage.get(key)`, `await storage.delete(key)` and `await storage.list(prefix)`.",
].join(" ");

/** For a turn that has the files of the chat at hand. */
const FILES =
  "This chat's files are at hand through the `workspace` tool. To change one, send only the parts that change with `str_replace`, all of them in one call; `view` it first unless its text is in front of you. What you changed that way must not be printed in your reply again. A new file, or one that changes nearly everywhere, is written whole in your reply. The person sees every file beside the chat, so call them by their names, such as index.html, and never mention where they are stored.";

/**
 * For a turn that makes something.
 *
 * Each sentence is there because of a way long work used to fail: deliverables
 * lost when the reply that held them was summarised, a page cut off at the
 * output limit and left like that, and a build that was picked up again and
 * started over because nothing said how far it had got.
 */
const BUILD = [
  "This turn makes something: the person wants a thing that works, not a description of it. Make it now, and settle what was left open yourself.",
  "What only the person can know is not yours to settle. In an invoice, an offer, a letter or another paper meant for real use, every address, account, tax number, contact, agreed date and name you were not given stays a marked gap such as [your IBAN], and at the end you say which of them are left to fill in. A web page or an app is no such paper: it gets believable sample content, and you do not mention any of this.",
  "A site of several files starts at `index.html`; relative <link href>, <script src> and ES `import` between the files all work. Name a report `something.md` and a deck `something.slides.md`.",
  "Never stop partway through a file. One that is cut off because it is long is carried on where it stopped.",
].join(" ");

/** For work that is over in one reply. */
const AT_ONCE = "Write all of its files straight away, one after another in one reply, without listing steps first.";

/** For work with parts, which is the only kind that is offered the checklist. */
const IN_STEPS =
  "Up to six files or so are written straight away, one after another in one reply. For more than that, or when one part has to work before the next can start, list the steps first with `todo_write` and keep the list up to date: it is shown back to you, and is how you know where you are when earlier messages are no longer visible.";

/**
 * Ceiling on the whole system prompt, in characters (~6k tokens).
 *
 * Every subsystem that landed since P3 added a block here — project
 * instructions, memory summary, recalled memories, the memory directory, the
 * skills index, the connectors index, and now the workspace. Each is
 * individually bounded, but nothing bounded their *sum*, and on a conversation
 * with a big project, many skills and a large build they compound into a prompt
 * that crowds out the conversation it is supposed to support.
 */
export const SYSTEM_PROMPT_MAX_CHARS = 24_000;

/**
 * A prompt section and how willing we are to lose it.
 *
 * Lower numbers survive. 0 is structural — who Atlas is, and the rules for a
 * build in progress — and is never dropped. The user's own words come next,
 * because discarding an instruction someone typed is worse than discarding an
 * index the model can query with a tool. The three tool indexes are last
 * precisely because they are recoverable: the model can still call `memory`,
 * `skill` or a connector without having seen the listing.
 */
interface PromptPart {
  text: string;
  priority: number;
}

function fit(parts: PromptPart[], max: number): string {
  const kept = parts.filter((p) => p.text.trim().length > 0);
  const size = (list: PromptPart[]) =>
    list.reduce((n, p) => n + p.text.length, 0) + Math.max(0, list.length - 1) * 2;

  if (size(kept) <= max) return kept.map((p) => p.text).join("\n\n");

  // Drop whole sections, least important first, rather than truncating several
  // of them: half a skills index is worse than none — it advertises skills whose
  // descriptions were cut mid-sentence.
  const order = kept
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.priority - a.p.priority || b.p.text.length - a.p.text.length);
  const dropped = new Set<number>();
  for (const { p, i } of order) {
    if (p.priority === 0) continue;
    if (size(kept.filter((_, j) => !dropped.has(j))) <= max) break;
    dropped.add(i);
  }
  const survivors = kept.filter((_, j) => !dropped.has(j));
  const joined = survivors.map((p) => p.text).join("\n\n");
  // Backstop: the structural sections alone are over budget, which means one of
  // them is pathological rather than the set being large.
  return joined.length <= max ? joined : joined.slice(0, max);
}

/** Compose the full system prompt from base + user style + custom instructions. */
export function buildSystemPrompt(ctx: SystemContext): string {
  // Told how files are written, a model that was asked for a plan writes them.
  const parts: PromptPart[] = [{ text: ctx.planning ? WHO : BASE, priority: 0 }];
  const push = (text: string | undefined, priority: number) => {
    if (text?.trim()) parts.push({ text: text.trim(), priority });
  };

  // Immediately after BASE: these rules change how every later instruction is
  // carried out, so they must not read as an afterthought appended to the end.
  if (ctx.files) parts.push({ text: FILES, priority: 0 });
  if (ctx.buildMode) parts.push({ text: `${BUILD} ${ctx.steps ? IN_STEPS : AT_ONCE}`, priority: 0 });
  if (ctx.files || ctx.buildMode) parts.push({ text: PAGES, priority: 0 });
  parts.push({ text: todayLine(), priority: 0 });
  // Priority 0, and for the same reason as the workspace block: the model cannot
  // ask about turns it does not know were removed. Without this sentence it
  // reads the summary as the whole conversation and answers from it — which is
  // exactly the confident-substitute failure the recall tool exists to prevent.
  if (ctx.hasFoldedContext)
    parts.push({
      text:
        "Earlier turns of this conversation have been folded out of your context to save room, " +
        "and replaced by a summary. That summary is lossy. Before relying on any specific " +
        "detail from before it — a name, a path, a number, a version, or what the user asked " +
        "for in their own words — call `recall_context` and read the original. Never fill a " +
        "gap in the summary with a plausible guess.",
      priority: 0,
    });

  const style = styleById(ctx.style).prompt;
  if (style) parts.push({ text: style, priority: 1 });
  if (ctx.displayName?.trim())
    parts.push({ text: `Address the user as ${ctx.displayName.trim()}.`, priority: 1 });
  push(ctx.aboutYou && `About the user (they provided this):\n${ctx.aboutYou.trim()}`, 1);
  push(
    ctx.responseGuidance && `How the user wants you to respond:\n${ctx.responseGuidance.trim()}`,
    1,
  );
  // Explicit precedence (spec §4.5): project instructions override the
  // account-level preferences above when they conflict. Stated outright rather
  // than relying on ordering, so the model is told which wins.
  push(
    ctx.projectInstructions &&
      "Project context and instructions. These take precedence over the account " +
        "preferences above wherever they conflict:\n" +
        ctx.projectInstructions.trim(),
    2,
  );
  // Priority 0: the build state is the one thing that cannot be recovered by
  // calling a tool, because the model would have to know the build existed in
  // order to ask about it. Dropping this is what re-creates the failure the
  // workspace was built to fix.
  push(ctx.workspaceContext, 0);
  // The tool can read it, so it goes before anything the person wrote does.
  push(ctx.openFile, 3);
  // The user's own words about what they want remembered, so it is stated
  // before the individual facts rather than left to be inferred from them.
  push(
    ctx.memorySummary &&
      "A summary of what you remember about the user, written and approved by them:\n" +
        ctx.memorySummary.trim(),
    3,
  );
  push(
    ctx.memories?.length
      ? "Relevant things you remember about the user from past chats (use if helpful, don't force it):\n" +
          ctx.memories.map((m) => `- ${m}`).join("\n")
      : undefined,
    3,
  );
  push(
    ctx.justSaved &&
      `The person has just asked you to remember this, and it is saved already: "${ctx.justSaved}". Confirm it in a few words. Do not save it again.`,
    1,
  );
  // Its own notes. When there are many only their names are here, and it gets a
  // file with the `memory` tool, which is why this can be dropped.
  push(ctx.memoryDirectory, 4);
  // Same progressive-disclosure bargain as memory files: the index is always
  // in context, the bodies are fetched with the `skill` tool when a task
  // matches. Placed after the user's own instructions so a skill cannot read
  // as outranking them.
  push(ctx.skillsIndex, 4);
  push(ctx.connectorsIndex, 4);
  // Told to the model as well as shown in the UI: it should not offer to
  // remember something it will be unable to save, and should not claim to have
  // saved anything. Priority 0 — a privacy promise is not a nice-to-have.
  if (ctx.incognito)
    parts.push({
      text:
        "This is a temporary chat. Nothing from it is saved — not the conversation, " +
        "not your memory files. Do not offer to remember anything, and do not claim you have.",
      priority: 0,
    });

  return fit(parts, SYSTEM_PROMPT_MAX_CHARS);
}
