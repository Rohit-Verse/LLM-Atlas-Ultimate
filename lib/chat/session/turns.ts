/**
 * A chat's turns: send, answer again, ask differently, carry on, get a second
 * opinion, and everything that follows an answer.
 *
 * All of it belongs to a conversation and none of it to the screen. Somebody
 * who asks for something and then opens another chat finds it finished when
 * they come back: the answer written, the chat named, the page that was built
 * tried out and mended, and what they had typed ahead sent. It used to stop
 * with the answer, so whoever looked elsewhere found half of it.
 *
 * What is on screen matters for three things only: reading an answer aloud,
 * opening a window, and saying that something is ready.
 */
import { announce } from "@/lib/atlas-events";
import type { WireEvent } from "@/lib/agent-core/loop";
import { THINKING } from "@/lib/agent-core/thinking";
import { todayLine } from "@/lib/agent-core/today";
import type { MessagePart } from "@/lib/agent-core/types";
import { getModelById } from "@/lib/catalog";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { verifyEntryOf, type VerifyTarget } from "@/lib/chat/artifact-doc";
import { describeGiveUp, repairLimitsFor, type RepairState } from "@/lib/chat/artifact-repair";
import { runArtifactRepair } from "@/lib/chat/artifact-repair-run";
import { isExecutable } from "@/lib/chat/artifact-sandbox";
import { browserOfChat } from "@/lib/chat/browser";
import { verifyArtifactInBrowser } from "@/lib/chat/artifact-verify-browser";
import type { StopReason } from "@/lib/chat/build-budget";
import { ancestorsOf, keepRecentFor, shouldAutoCompact, type FoldSummary } from "@/lib/chat/compact";
import { entryPathOf, fileKind } from "@/lib/chat/file-kinds";
import { loadFoldSummary } from "@/lib/chat/fold-repo";
import { filesInText, toolFiles } from "@/lib/chat/made-files";
import { extractMemory, type MemoryItem } from "@/lib/chat/memory";
import { needsWeb } from "@/lib/chat/needs-web";
import { paidUsd } from "@/lib/chat/paid";
import { partsOf, writtenText } from "@/lib/chat/parts";
import { dequeue, enqueue, holdQueue, moveQueue, releaseQueue, useQueueStore } from "@/lib/chat/queue";
import { resumeInstruction, shouldAutoResume } from "@/lib/chat/resume";
import { shouldOfferTools, toolSupportFor } from "@/lib/chat/tool-support";
import { chatAtlasBus, showScript } from "@/lib/chat/shell/terminals";
import { activePath, leftBehind } from "@/lib/chat/tree";
import { tasksFrom } from "@/lib/chat/workspace/tasks";
import { todosOf } from "@/lib/plan/steps";
import { startJob } from "@/lib/work/jobs";
import { uuid, type Attachment, type ChatMessage, type StudyLog, type WebSource } from "@/lib/chat/types";
import { toRelativePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { refreshQuota } from "@/lib/hooks/use-quota";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import { resolveTool } from "@/lib/mcp/bridge";
import type { Connector } from "@/lib/mcp/registry";
import { readPage } from "@/lib/research/client";
import { study } from "@/lib/research/study";
import type { WebAnswer } from "@/lib/research/search";
import { postSSE } from "@/lib/sse-client";
import { titleFrom, useChatStore } from "@/lib/store/chat-store";
import { currentEntitlements, featureAllowed } from "@/lib/store/entitlements-store";
import { buildSystemPrompt, useSettingsStore } from "@/lib/store/settings-store";
import type { AtlasToolPorts } from "@/lib/tools/atlas";
import { followChats } from "./activity";
import { afterTurn } from "./after-turn";
import { ask } from "./asks";
import { councilPrompt, hearCouncil, heard, pickCouncil, SEATS } from "./council";
import { browserTurnPorts } from "./browser-ports";
import { proposeMemories } from "./memory-proposals";
import { createPlanGate } from "./plan-first";
import { prepareTurn, type PreparedTurn, type PrepareTurnInput, type ProjectSnapshot } from "./prepare-turn";
import { runRepairTurn } from "./repair-turn";
import { EMPTY_RUN_METERS, isRunning, NO_CONVERSATION, stopRun, useChatRunStore } from "./run-store";
import { runChatTurn, type TurnSink } from "./run-turn";
import { generateTitle } from "./title";
import { makeChatToolRunner, type ChatPost } from "./tool-runner";
import { createTurnSink } from "./turn-sink";

/** Everything a turn reads from the app, as the screen of its conversation has it, or last had it. */
export interface TurnContext {
  activeModelId: string;
  keyHeaders: Record<string, string>;
  /** A request would need a key the user has not given. */
  needsKey: (modelId: string) => boolean;
  openKeyDialog: () => void;
  githubKey?: string;
  toolSupport: { negatives: Record<string, number>; viaText: Record<string, number> };
  recordToolsUnsupported: (modelId: string) => void;
  recordToolsViaText: (modelId: string) => void;
  memItems: MemoryItem[];
  memorySummary?: string;
  addMemory: (fact: string, source: "auto") => void;
  incognito: boolean;
  project: ProjectSnapshot | null;
  pendingProjectId: string | null;
  clearPendingProject: () => void;
  connectors: Connector[];
  /** The file of this chat that is on screen, by name. */
  openFile?: string;
  /** One of its files changed. */
  refreshFiles: () => void;
  /** A tool made a picture, a spreadsheet or the like. */
  refreshProduced: () => void;
  foldSummary: { current: FoldSummary | null };
  compact: (auto?: boolean) => Promise<boolean>;
  stopSummary: () => void;
  clearFoldNotice: () => void;
  /** How full the model's memory of this conversation is, 0 to 1. */
  contextUsage: () => number;
  /** The page this conversation stands beside, for the model. */
  page?: () => string;
  atlasPorts: { current: AtlasToolPorts };
  search: (query: string, count?: number) => Promise<WebAnswer>;
  speak: (messageId: string, text: string) => void;
  /** Something happened in a chat nobody is looking at. */
  tell: (chat: string, what: "ready" | "failed" | "asks") => void;
}

followChats();

const contexts = new Map<string, TurnContext>();
/** The conversation somebody is looking at. */
let watched: string | null = null;

export const setTurnContext = (chat: string, c: TurnContext): void => void contexts.set(chat, c);

/** A conversation comes on screen. Returns what ends that. */
export function watchChat(chat: string): () => void {
  watched = chat;
  return () => {
    if (watched === chat) watched = null;
    forget(chat);
  };
}

const seen = (chat: string) => watched === chat;
const store = () => useChatStore.getState();
const runs = () => useChatRunStore.getState();
/** Settings as they are now, not as they were when the turn began. */
const live = () => useSettingsStore.getState();
const pathOf = (chat: string): ChatMessage[] => {
  const tree = store().treeOf(chat);
  return tree ? activePath(tree) : [];
};
const nodeOf = (chat: string, id: string) => store().treeOf(chat)?.nodes[id];

function contextOf(chat: string): TurnContext {
  const c = contexts.get(chat) ?? contexts.get(NO_CONVERSATION);
  if (!c) throw new Error("this chat is not open");
  return c;
}

// ── One thing at a time in a conversation ────────────────────────────────────

interface Work {
  run: AbortController;
  /** Everything is done: the answer, and what follows it. */
  over: Promise<void>;
}
const works = new Map<string, Work>();

/** Something goes on in it: an answer is written, or what it made is saved, tried out and mended. */
export const isOccupied = (chat: string): boolean => works.has(chat);

/** Settles at once when it is stopped, whatever becomes of the work. */
const unlessStopped = <T,>(signal: AbortSignal, work: Promise<T>): Promise<T | null> =>
  Promise.race([work, new Promise<null>((resolve) => (signal.aborted ? resolve(null) : signal.addEventListener("abort", () => resolve(null), { once: true })))]);

function forget(chat: string): void {
  if (!seen(chat) && !works.has(chat)) contexts.delete(chat);
}

/**
 * Take the conversation for one piece of work, from the moment of asking: in
 * between a second answer could start, and Stop had nothing to stop. Trying out
 * and mending what the last answer made gives way to it.
 */
function start(chat: string, asstId: string, job: (run: AbortController) => Promise<void>): Promise<void> {
  const before = works.get(chat);
  before?.run.abort();
  const run = new AbortController();
  runs().begin(chat, asstId, run, EMPTY_RUN_METERS);
  runs().setSide(chat, { searching: false, research: null, repair: null, settling: false });
  const letGo = store().keep(chat);
  const over = (async () => {
    try {
      if (before) await before.over;
      await job(run);
    } catch (e) {
      // Whatever it was, the chat must not stay taken.
      console.error("[chat] a turn broke off", e);
    } finally {
      runs().end(chat, run);
      if (works.get(chat)?.run === run) {
        works.delete(chat);
        runs().setSide(chat, { searching: false, settling: false });
        const last = pathOf(chat).at(-1);
        // What waits in line goes out when the answer before it is really done.
        nextInLine(chat);
        if (!seen(chat) && !works.has(chat) && !run.signal.aborted && last?.role === "assistant") {
          contexts.get(chat)?.tell(chat, last.error || last.cutShort ? "failed" : "ready");
        }
      }
      letGo();
      forget(chat);
    }
  })();
  works.set(chat, { run, over });
  return over;
}

/** What waits on the start screen, written without a connection, begins a chat: there is none yet to add it to. */
const chatOrNew = (chat: string): string | null => (chat === NO_CONVERSATION ? null : chat);

/** Send the first of the messages that wait, when nothing stands in its way. */
export function nextInLine(chat: string): void {
  const line = useQueueStore.getState().lines[chat];
  const c = contexts.get(chat);
  if (!c || !line?.items.length || line.held || isOccupied(chat) || !navigator.onLine || c.needsKey(c.activeModelId)) return;
  const next = dequeue(chat);
  if (next) void send(chatOrNew(chat), next.text, next.attachments);
}

/** Stop the answer and what follows it. What waits in line waits for the person to say go. */
export function stop(chat: string): void {
  holdQueue(chat);
  stopRun(chat);
  works.get(chat)?.run.abort();
  if (seen(chat)) contexts.get(chat)?.stopSummary();
}

/** Send this one of the messages that wait, instead of what is going on. */
export async function sendNow(chat: string, messageId: string): Promise<void> {
  const going = works.get(chat);
  if (going) {
    stop(chat);
    await going.over;
  }
  const m = dequeue(chat, messageId);
  releaseQueue(chat);
  if (m) await send(chatOrNew(chat), m.text, m.attachments);
}

// ── Asking ───────────────────────────────────────────────────────────────────

const postWith =
  (c: TurnContext, signal: AbortSignal, except?: string): ChatPost =>
  (body) =>
    // A free model that stays silent may be stood in for by another free one;
    // the reply says which one answered.
    postSSE<WireEvent>("/api/v1/router/chat", { freeSwap: true, except, ...body }, signal, c.keyHeaders);

/** While a chat is still being read there is nothing yet to add to. */
function read(chat: string, signal: AbortSignal): Promise<unknown> {
  if (store().treeOf(chat)) return Promise.resolve();
  let off = () => {};
  const there = new Promise<void>((resolve) => {
    off = useChatStore.subscribe((s) => void (s.treeOf(chat) && resolve()));
  });
  return unlessStopped(signal, there).finally(() => off());
}

/** `chat` is null for the first message of a new one. */
export function send(chat: string | null, text: string, atts: Attachment[], opts?: { voice?: boolean }): Promise<void> {
  const key = chat ?? NO_CONVERSATION;
  if (!text.trim() && atts.length === 0) return Promise.resolve();
  // Said into an answer that is still being written: after it, and never lost.
  if (isRunning(key)) return Promise.resolve(enqueue(key, text, atts));
  const c = contextOf(key);
  if (seen(key)) c.stopSummary();

  const modelId = c.activeModelId;
  if (c.needsKey(modelId)) {
    if (seen(key)) c.openKeyDialog();
    return Promise.resolve();
  }

  // It has its id at once; only saving it takes time.
  const created = chat ? null : store().ensureConversation(text || atts[0]?.name || "New chat", modelId, c.pendingProjectId);
  const id = chat ?? store().activeId;
  if (!id) return Promise.resolve();
  if (!chat) {
    // Until its own screen says otherwise.
    setTurnContext(id, c);
    moveQueue(NO_CONVERSATION, id);
  }

  return start(id, "", async (run) => {
    if (created) {
      await created;
      c.clearPendingProject();
    }
    await read(id, run.signal);

    if (live().memory) {
      const fact = extractMemory(text);
      if (fact) c.addMemory(fact, "auto");
    }

    // On screen first: research can take a minute, and the message must not
    // seem lost while it runs.
    const userId = uuid();
    await store().addMessage({ id: userId, role: "user", content: text, attachments: atts.length ? atts : undefined, createdAt: Date.now() }, true, id);
    const found = await searchFor(id, modelId, userId, text, run);
    if (!found) return;

    // Compact between turns, never mid-turn: the user's message is recorded,
    // nothing is streaming, and the fold shows before the answer starts. Of a
    // chat that is not on screen the loop itself makes room when it has to.
    if (seen(id) && shouldAutoCompact(c.contextUsage(), pathOf(id), keepRecentFor(getModelById(modelId)?.contextWindow))) await c.compact(true);

    const asstId = uuid();
    await store().addMessage({ id: asstId, role: "assistant", content: "", model: modelId, createdAt: Date.now() }, false, id);
    const followUp = opts?.voice ? null : await council(id, run, asstId, modelId, found.sources);
    if (run.signal.aborted) return void (await store().persistMessage(asstId, id));
    await streamInto(id, run, asstId, modelId, { sources: found.sources, ...(opts?.voice ? { voice: true, verify: false } : {}), ...(followUp ? { followUp, plain: true } : {}) });
  });
}

/**
 * Hear what several models say to the last message, where that is wanted.
 * Returns what the answer is to be written from, or null for an ordinary one:
 * nobody asked for a council, or fewer than two of them had anything to say.
 */
async function council(chat: string, run: AbortController, asstId: string, modelId: string, sources?: WebSource[]): Promise<string | null> {
  if (!live().council) return null;
  // One question, not every one from now on: it takes four answers to give one.
  live().set({ council: false });
  const env = await getRouteEnv().catch(() => null);
  if (!env) return null;
  const { seats, reserves } = pickCouncil(modelId, env, Math.min(SEATS, currentEntitlements().compareLanes));
  if (seats.length < 2) return null;
  const c = contextOf(chat);
  const answers = await hearCouncil({
    seats,
    reserves,
    signal: run.signal,
    onChange: (council) => store().patchMessage(asstId, { council }, chat),
    ask: async (model, signal) => {
      const turn = await prepareTurn({ ...(await inputFor(chat, asstId, model, { sources })), plain: true }, browserTurnPorts);
      return postWith(c, signal)({ modelId: model, messages: turn.routerMessages, thinkingTokens: turn.thinkingTokens, maxTokens: 6_000, freeSwap: false });
    },
  });
  store().patchMessage(asstId, { council: answers }, chat);
  await store().persistMessage(asstId, chat);
  return heard(answers).length > 1 ? councilPrompt(answers, (id) => getModelById(id)?.name ?? id) : null;
}

/** What a turn of this chat is made from, as it is now. */
async function inputFor(chat: string, asstId: string, modelId: string, opts: StreamOptions): Promise<PrepareTurnInput> {
  const c = contextOf(chat);
  const path = pathOf(chat);
  return {
    asstId,
    modelId,
    path,
    left: leftBehind(store().treeOf(chat)?.nodes ?? {}, path),
    foldSummary: await summaryOf(chat),
    searchSources: opts.sources,
    carriedSources: opts.carryOn?.sources,
    followUp: opts.followUp,
    plain: opts.plain,
    voice: opts.voice,
    conversationId: chat,
    settings: live(),
    memItems: c.memItems,
    memorySummary: c.memorySummary,
    incognito: c.incognito,
    project: c.project,
    connectors: c.connectors,
    openFile: c.openFile,
    page: c.page?.(),
    toolSupport: c.toolSupport,
    now: Date.now(),
  };
}

/** What was looked up before the answer. */
interface Looked {
  sources?: WebSource[];
  research?: StudyLog;
  /** The person did not want the plan, and has not said what instead. */
  declined?: boolean;
}

/** Research, or one search for a model that cannot search by itself. */
async function maybeSearch(chat: string, modelId: string, text: string, signal: AbortSignal): Promise<Looked> {
  if (!text.trim()) return {};
  const c = contextOf(chat);
  if (live().research && featureAllowed("deepResearch")) {
    runs().setSide(chat, { research: { questions: [], steps: [], done: false } });
    // What was said before: "and in Europe?" is a question about that.
    const talk = pathOf(chat)
      .slice(-7, -1)
      .map((m) => `${m.role === "user" ? "Person" : "Atlas"}: ${m.content.replace(/\s+/g, " ").slice(0, 600)}`)
      .join("\n");
    const result = await study(text, talk, todayLine(), {
      ask: (system, prompt) => askAside(postWith(c, signal), modelId, system, prompt),
      approve: (plan) => {
        if (!seen(chat)) c.tell(chat, "asks");
        return ask(chat, { kind: "plan", plan }, signal);
      },
      search: (q) => c.search(q, 6),
      read: readPage,
      signal,
      onProgress: (log) => runs().setSide(chat, { research: { ...log, done: false } }),
    });
    if (!result) return { declined: true };
    // As with "Plan first": the yes ends it, and the next message is an ordinary one.
    live().set({ research: false });
    runs().setSide(chat, { research: { ...result.log, done: true } });
    return { sources: result.sources, research: result.log };
  }
  // A model that can call `web_search` itself decides when to search.
  if (!live().webSearch || shouldOfferTools(toolSupportFor(getModelById(modelId), c.toolSupport.negatives)) || !needsWeb(text)) return {};
  const { sources } = await c.search(text, 5);
  return sources.length ? { sources } : {};
}

/** One short answer on the side, as text. Nothing when the model has none. */
async function askAside(post: ChatPost, modelId: string, system: string, prompt: string): Promise<string> {
  let said = "";
  try {
    const messages = [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ];
    for await (const ev of post({ modelId, messages, thinkingTokens: THINKING.aside, maxTokens: 2_000 })) {
      if (ev.type === "delta") said += ev.text;
      else if (ev.type === "error") return "";
    }
  } catch {
    return "";
  }
  return said;
}

/**
 * Search for a message that is already on screen, and attach what was found.
 * Null when Stop was pressed meanwhile: there is no reply to start then.
 */
async function searchFor(chat: string, modelId: string, userId: string, text: string, { signal }: AbortController): Promise<Looked | null> {
  if (signal.aborted) return null;
  runs().setSide(chat, { searching: true });
  try {
    const found = await unlessStopped(signal, maybeSearch(chat, modelId, text, signal));
    if (!found || found.declined) {
      runs().setSide(chat, { research: null });
      if (found && !signal.aborted) {
        await store().addMessage({ id: uuid(), role: "assistant", content: "All right, nothing has been looked up. What should I find out instead?", parentId: userId, createdAt: Date.now() }, false, chat);
      }
      return null;
    }
    if (found.sources) {
      store().patchMessage(userId, { sources: found.sources, ...(found.research && { research: found.research }) }, chat);
      await store().persistMessage(userId, chat);
    }
    return found;
  } finally {
    runs().setSide(chat, { searching: false });
  }
}

/**
 * Hand an answer to another model for review. The review is a new reply under
 * the answer, so both stay readable and the thread can go on from either; the
 * answer itself is untouched.
 */
export function secondOpinion(chat: string, answerId: string, modelId: string): Promise<void> {
  const answer = nodeOf(chat, answerId);
  if (isRunning(chat) || answer?.role !== "assistant") return Promise.resolve();
  const id = uuid();
  return start(chat, id, async (run) => {
    await store().addMessage({ id, role: "assistant", content: "", model: modelId, parentId: answerId, secondOpinionOf: answerId, createdAt: Date.now() }, false, chat);
    await streamInto(chat, run, id, modelId, { verify: false, followUp: SECOND_OPINION_INSTRUCTION, except: answer.model });
  });
}

/** What the reviewing model is asked to do. Sent, never shown. */
export const SECOND_OPINION_INSTRUCTION =
  "Give a second opinion on the previous assistant answer, which another model wrote. " +
  "Check it for factual errors, missing considerations and weak reasoning. Say plainly " +
  "where you agree and where you disagree, and why. Where you disagree, give the corrected " +
  "or better answer. Be concise, and do not repeat the parts that are right.";

/** Answer again, beside the first answer. Given the question itself, answer that: nothing came back the last time. */
export function regenerate(chat: string, id: string, modelId?: string): Promise<void> {
  const node = nodeOf(chat, id);
  if (isRunning(chat) || !node) return Promise.resolve();
  const model = modelId ?? node.model ?? contextOf(chat).activeModelId;
  const asstId = uuid();
  return start(chat, asstId, async (run) => {
    const parentId = node.role === "user" ? node.id : (node.parentId ?? null);
    await store().addMessage({ id: asstId, role: "assistant", content: "", model, parentId, createdAt: Date.now() }, false, chat);
    await streamInto(chat, run, asstId, model);
  });
}

/** Ask the same thing differently, beside the first question. */
export function editUser(chat: string, userId: string, text: string): Promise<void> {
  const node = nodeOf(chat, userId);
  if (isRunning(chat) || !text.trim() || !node) return Promise.resolve();
  const c = contextOf(chat);
  return start(chat, "", async (run) => {
    // Branching from a folded turn would answer a question whose context had
    // been summarised away, so unfold the line back to the root first.
    const path = pathOf(chat);
    if (path.some((m) => m.folded)) {
      const toUnfold = ancestorsOf(path, userId).filter((id) => path.find((m) => m.id === id)?.folded);
      if (toUnfold.length) await store().foldMessages(toUnfold, false);
      c.clearFoldNotice();
    }
    const id = uuid();
    await store().addMessage({ id, role: "user", content: text, attachments: node.attachments, parentId: node.parentId ?? null, createdAt: Date.now() }, true, chat);
    const found = await searchFor(chat, c.activeModelId, id, text, run);
    if (!found) return;
    const asstId = uuid();
    await store().addMessage({ id: asstId, role: "assistant", content: "", model: c.activeModelId, parentId: id, createdAt: Date.now() }, false, chat);
    await streamInto(chat, run, asstId, c.activeModelId, { sources: found.sources });
  });
}

/**
 * Carry a reply on: one that was cut off when the page closed, the connection
 * went or the model could write no more, or one that a limit ended. It goes on
 * in the same place with everything it had done, so nothing is looked up or
 * written twice.
 */
export function carryOn(chat: string, id: string): Promise<void> {
  const node = nodeOf(chat, id);
  if (isRunning(chat) || node?.role !== "assistant") return Promise.resolve();
  const model = node.model ?? contextOf(chat).activeModelId;
  if (!wentSomewhere(node)) return regenerate(chat, id, model);
  return start(chat, id, (run) => goOn(chat, run, id, model));
}

// An error stands where the answer would be; it is not something that was said.
const saidIn = (node: ChatMessage) => partsOf(node.error ? { ...node, content: "" } : node);
const wentSomewhere = (node: ChatMessage) => saidIn(node).some((p) => p.type === "text" || p.type === "tool");

async function goOn(chat: string, run: AbortController, id: string, model: string): Promise<void> {
  const node = nodeOf(chat, id);
  if (!node) return;
  // A limit ends a reply in whole sentences. Where the work got to is in its checklist.
  let more: string | undefined;
  if (node.stoppedBy) more = resumeInstruction((await workspaceSnapshot(chat).catch(() => null)) ?? { files: [], tasks: [] });
  await streamInto(chat, run, id, model, {
    carryOn: { parts: saidIn(node), more, sources: node.sources, count: (node.resumeCount ?? 0) + (node.stoppedBy ? 1 : 0) },
  });
}

// ── The answer ───────────────────────────────────────────────────────────────

/** What stands in for its first messages. One that no longer fits them is ignored where it is used. */
const summaryOf = async (chat: string): Promise<FoldSummary | null> =>
  (seen(chat) && contextOf(chat).foldSummary.current) || loadFoldSummary(chat).catch(() => null);

interface StreamOptions {
  sources?: WebSource[];
  /** Try out what it made. On unless told otherwise. */
  verify?: boolean;
  /** What this same reply had done, to go on from; `count` is how often a limit had ended it. */
  carryOn?: { parts: MessagePart[]; more?: string; sources?: WebSource[]; count: number };
  /** A closing instruction sent but never shown; see `PrepareTurnInput`. */
  followUp?: string;
  /** The model that must not stand in for this one. */
  except?: string;
  /** Without tools. */
  plain?: boolean;
  /** The answer will be read aloud. */
  voice?: boolean;
}

/**
 * Stream a completion into a reply that is there already. History, prompt,
 * memory and search context come from the path it is on, so this powers
 * first-send, regenerate, edit and carrying on alike.
 */
async function streamInto(chat: string, run: AbortController, asstId: string, modelId: string, opts: StreamOptions = {}): Promise<void> {
  const c = contextOf(chat);
  const { signal } = run;
  const verify = opts.verify ?? true;
  const resumeCount = opts.carryOn?.count ?? 0;
  // The yes to a plan ends plan mode, so one that is carried on in it has none yet.
  const planFirst = live().planMode && !opts.followUp && !opts.voice;
  /** Its screen reads its files when it is opened; until then nobody asks for them. */
  const refreshFiles = () => {
    if (seen(chat)) contextOf(chat).refreshFiles();
  };

  // The same work goes on, but the answer before this one had ended.
  if (!isRunning(chat)) runs().begin(chat, asstId, run, EMPTY_RUN_METERS);
  runs().setSide(chat, { settling: false });
  const input = await inputFor(chat, asstId, modelId, opts);
  const { left } = input;
  const turn = await prepareTurn({ ...input, planFirst }, browserTurnPorts).catch((e: Error) => {
    store().patchMessage(asstId, { content: `This could not be started: ${e.message}`, error: true }, chat);
    return null;
  });
  if (!turn || signal.aborted) return void (await store().persistMessage(asstId, chat));

  const { budget } = turn;
  if (turn.used) store().patchMessage(asstId, { used: turn.used }, chat);
  runs().setSide(chat, { systemChars: turn.system.length });
  // The page of the reply this one replaces is gone from its files.
  if (left?.size) refreshFiles();

  runs().write(chat, asstId, run, { ...EMPTY_RUN_METERS, maxRounds: budget.limits.maxRounds, maxUsd: budget.limits.maxUsd });
  const reply = createTurnSink(chat, asstId);
  const name = naming(chat, modelId, turn, aside(c));
  const sink: TurnSink = {
    ...reply,
    patch: (partial) => {
      reply.patch(partial);
      name(reply.current());
    },
  };
  const post = postWith(c, signal, opts.except);
  const env = await getRouteEnv().catch(() => null);
  const fallbackModels = (id: string) => fallbackModelsFor(id, env).filter((m) => m !== opts.except);
  /** The run waits here until the person answers, or Stop is pressed. */
  const put: typeof ask = (to, what, until) => {
    if (!seen(to)) contextOf(to).tell(to, "asks");
    return ask(to, what, until);
  };

  const plan = planFirst
    ? createPlanGate({
        ask: (text) => put(chat, { kind: "plan", plan: text }, signal),
        connectorReads: (name) => resolveTool(c.connectors, name)?.tool.annotations?.readOnlyHint === true,
        onApproved: async (text) => {
          // As in Code: the yes ends plan mode, and the next message is an ordinary one.
          live().set({ planMode: false });
          sink.patch({ plan: text });
          // Its steps are what is worked through, where files are made: those tick them.
          const steps = todosOf(text);
          const ledger = turn.stores?.ledger;
          if (!steps.length || !ledger) return false;
          await ledger.replace(tasksFrom(chat, steps));
          sink.patch({ todos: steps });
          return true;
        },
      })
    : undefined;
  const browser = browserOfChat(chat, signal, () => c.openFile, async (ask) => {
    const pending = { surface: "atlas" as const, toolName: "chrome", connectorId: "atlas", connectorName: "Atlas", tool: "chrome", description: "Chrome", args: JSON.stringify(ask) };
    return (await turn.budget.outside(() => put(chat, { kind: "approval", pending }, signal))) === true;
  });
  const scripts = new Set<string>();
  const runner = makeChatToolRunner({
    plan,
    browser,
    modelId,
    conversationId: chat,
    asstId,
    signal,
    turn,
    settings: live(),
    githubToken: c.githubKey || undefined,
    connectors: c.connectors,
    // Read at call time, so availability that resolves mid-turn is used.
    atlas: () => c.atlasPorts.current,
    search: c.search,
    fetchPage: readPage,
    post,
    costOf: (u) => paidUsd(modelId, u.promptTokens, u.completionTokens, u.imageTokens),
    fallbackModels,
    toolPolicy: () => live().toolPolicy,
    requestApproval: (pending) => put(chat, { kind: "approval", pending }, signal),
    host: {
      startJob: (what) => startJob(`chat:${chat}`, what, signal),
      onToolProgress: (callId, chunk) => {
        runs().appendProgress(chat, callId, chunk);
        if (scripts.has(callId)) chatAtlasBus(chat).writeAgent(chunk);
      },
      askUser: ({ question, options }) => put(chat, { kind: "question", question, options }, signal),
      onTodos: (todos) => sink.patch({ todos }),
      onWorkspaceChanged: refreshFiles,
      // Pinned to the turn that made it, where the user is looking.
      onBlobWritten: (file) => {
        if (seen(chat)) contextOf(chat).refreshProduced();
        sink.patch({ producedFiles: [...(sink.current()?.producedFiles ?? []).filter((f) => f.path !== file.path), file] });
      },
    },
  });

  /** What it runs shows in the terminal as well. */
  const runTool: typeof runner.runTool = (name, args, callId) => {
    if (name === "run_python") {
      scripts.add(callId);
      showScript(chat, args);
    }
    return runner.runTool(name, args, callId);
  };

  let failed = false;
  let unapproved = false;
  try {
    const result = await runChatTurn({
      asstId,
      modelId,
      conversationId: chat,
      turn,
      resumeCount,
      ctrl: run,
      post,
      runTool,
      plan,
      trimTranscript: true,
      sink,
      fallbackModels,
      costOf: paidUsd,
      carryOn: opts.carryOn,
      callbacks: {
        onMeters: (update) => runs().setMeters(chat, update),
        onClock: (update) => runs().setClock(chat, update),
        onFiles: refreshFiles,
        onKeyRequired: () => seen(chat) && c.openKeyDialog(),
        onToolsUnsupported: c.recordToolsUnsupported,
        onToolsViaText: c.recordToolsViaText,
        // Asked to research, an answer that cites nothing has to say so.
        onWarning: (warning) => turn.lastUser?.research && sink.patch({ sourceNote: warning }),
        onComplete: (finalText) => {
          if (!seen(chat)) return;
          announce("Response complete");
          if (live().voiceAutoRead && finalText) c.speak(asstId, finalText);
        },
      },
    });
    failed = !!result.failure;
    unapproved = result.unapproved;
    if (failed) holdQueue(chat);
  } finally {
    browser.close();
    runs().setSide(chat, { settling: true });
    runs().end(chat, run);
  }
  name(reply.current(), true);
  // It may have used up part of the free allowance.
  refreshQuota();
  await settle(chat, run, { asstId, modelId, turn, failed, unapproved, verify, resumeCount, refreshFiles });
}

/** A request of its own, so Stop on the next turn cannot cut it. */
const aside = (c: TurnContext) => postWith(c, AbortSignal.timeout(45_000));

/** By then an answer has said what it is about. */
const TELLING = 300;

/**
 * Give a new chat its name: as soon as the answer shows what it is about, or
 * when it has ended. A build takes minutes, and all that time it stood in the
 * list, and in the notice that it was ready, as the first words of the question.
 * A name it was given is never replaced.
 */
function naming(chat: string, modelId: string, turn: PreparedTurn, post: ChatPost) {
  const asked = turn.lastUser?.content ?? "";
  const unnamed = () => store().conversations.find((x) => x.id === chat)?.title === titleFrom(asked);
  let done = turn.history.length !== 1;
  return (reply: ChatMessage | undefined, over = false) => {
    if (done || !reply || reply.error) return;
    const said = writtenText(reply);
    if (over ? !said.trim() : said.length < TELLING && !partsOf(reply).some((p) => p.type === "tool" && p.status !== "writing")) return;
    done = true;
    if (!unnamed()) return;
    void generateTitle(post, modelId, asked, said).then((title) => {
      if (title && unnamed()) void store().rename(chat, title);
    });
  };
}

// ── After the answer ─────────────────────────────────────────────────────────

interface Ended {
  asstId: string;
  modelId: string;
  turn: PreparedTurn;
  failed: boolean;
  /** Nobody said yes to a plan, so nothing in it counts as made. */
  unapproved: boolean;
  verify: boolean;
  resumeCount: number;
  refreshFiles: () => void;
}

/** Keep what it made, then try out what was built and mend it. */
async function settle(chat: string, run: AbortController, { asstId, modelId, turn, failed, unapproved, verify, resumeCount, refreshFiles }: Ended): Promise<void> {
  const c = contextOf(chat);
  const tree = store().treeOf(chat);
  // Deleted meanwhile.
  if (!tree) return;
  const reply = tree.nodes[asstId];
  const finalText = reply?.content ?? "";
  const conv = store().conversations.find((x) => x.id === chat);
  const userText = turn.lastUser?.content ?? "";
  const changed = await afterTurn({
    convId: chat,
    asstId,
    finalText,
    files: unapproved ? [] : reply && !reply.error ? filesInText(reply) : undefined,
    toolWrote: reply && toolFiles(partsOf(reply)),
    left: turn.left,
    index: live().memory && conv ? { conversation: { id: conv.id, title: conv.title, updatedAt: conv.updatedAt }, thread: activePath(tree) } : null,
  });
  // Also when none was kept: what was last seen of a write that failed is still on screen.
  refreshFiles();

  // Suggest what is worth remembering about the user. Never in incognito, and
  // not when the user already said "remember …" this turn (that was saved
  // directly). Not awaited: it is a nicety after the answer.
  if (live().memory && !c.incognito && !failed && !run.signal.aborted && finalText.trim() && !extractMemory(userText)) {
    const letGo = store().keep(chat);
    void proposeMemories(
      aside(c),
      modelId,
      userText,
      finalText,
      [...c.memItems.map((m) => m.content), ...(c.project?.notes ?? [])],
    )
      .then((facts) => {
        if (!facts.length) return;
        store().patchMessage(asstId, { memoryProposals: facts }, chat);
        return store().persistMessage(asstId, chat);
      })
      .finally(letGo);
  }

  if (run.signal.aborted || failed) return;
  // Pick the build back up, if the user allowed it: only a round-cap stop, and
  // only up to `autoContinueRounds`, which defaults to 0. What it made is tried
  // out when it is all there.
  if (reply?.stopReason && shouldAutoResume(reply.stopReason as StopReason, resumeCount, live().autoContinueRounds)) {
    return goOn(chat, run, asstId, modelId);
  }
  // What stopped halfway is not tried out: its errors would say only that.
  if (verify && changed.length && !reply?.truncated && !reply?.cutShort) await tryAndMend(chat, run, asstId, modelId, changed, refreshFiles);
}

/**
 * Run what this turn made or changed, out of sight, and mend it if it is
 * broken. Silent when it works, never when it does not.
 */
async function tryAndMend(chat: string, run: AbortController, asstId: string, modelId: string, changed: string[], refreshFiles: () => void): Promise<void> {
  if (!live().autoVerifyArtifacts || typeof window === "undefined") return;
  const c = contextOf(chat);

  // The page that changed. When only a part of one did, the one on screen.
  const page = entryPathOf(changed.filter((p) => isExecutable(fileKind(p).kind))) ?? c.openFile;
  // Straight from storage: they were written moments ago and React has not re-rendered.
  const snapshot = async (): Promise<VerifyTarget | null> =>
    verifyEntryOf(
      (await workspaceSnapshot(chat)).files.map((f) => {
        const path = toRelativePath(f.path);
        return { path, versions: [{ code: f.content, type: fileKind(path).kind }] };
      }),
      page,
    );
  const target = await snapshot().catch(() => null);
  if (!target) return;

  /** Not once something else was asked for: that one is about to show its own. */
  const show = (repair: RepairState) => {
    if (works.get(chat)?.run === run) runs().setSide(chat, { repair });
  };
  const limits = repairLimitsFor({ maxAttempts: live().autoRepairAttempts, maxUsd: live().artifactRepairMaxUsd });
  const browser = browserOfChat(chat, run.signal, () => target.entry);
  const { state } = await runArtifactRepair(target.entry, limits, {
    verify: async () => {
      const fresh = await snapshot();
      return fresh && unlessStopped(run.signal, verifyArtifactInBrowser(fresh, window.location.origin));
    },
    repairTurn: async (instruction, strategy) =>
      runRepairTurn(
        {
          asstId,
          modelId,
          convId: chat,
          entry: target.entry,
          instruction,
          path: pathOf(chat),
          left: leftBehind(store().treeOf(chat)?.nodes ?? {}, pathOf(chat)),
          foldSummary: await summaryOf(chat),
          system: buildSystemPrompt({
            style: live().style,
            displayName: live().displayName,
            aboutYou: live().aboutYou,
            responseGuidance: live().responseGuidance,
            files: true,
            incognito: c.incognito,
          }),
          signal: run.signal,
        },
        {
          post: postWith(c, run.signal),
          // The first try has the error and its line. When that was not it, the page itself has to be looked at.
          browser: strategy === "minimal_fix" ? undefined : browser,
          onFilesChanged: refreshFiles,
          patchMessage: (id, patch) => store().patchMessage(id, patch, chat),
          costOf: paidUsd,
        },
      ),
    // Stopped, or another version of the answer was picked meanwhile.
    shouldStop: () => run.signal.aborted || pathOf(chat).at(-1)?.id !== asstId,
    onState: show,
  }).finally(browser.close);

  show(state);
  if (state.status === "gave_up" && state.surviving.length) {
    // Its card shows how many, also when the pane is closed. What is Atlas's own fault is not a fault of the page.
    if (state.gaveUpBecause !== "unfixable") {
      store().patchMessage(asstId, { artifactErrors: state.surviving }, chat);
      await store().persistMessage(asstId, chat);
    }
    if (seen(chat) && !run.signal.aborted) announce(describeGiveUp(state));
  }
}
