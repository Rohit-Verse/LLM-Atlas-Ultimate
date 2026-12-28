"use client";

/**
 * The Atlas Code workspace store: one open project, its files and editor
 * tabs, its terminal, and the agent conversation about it.
 *
 * The turn itself is `lib/code/engine/turn.ts`. This store supplies its ports
 * (the persisted workspace, the router stream, approvals, questions, plan
 * approval) and turns its events into the timeline the panels render.
 *
 * What is persisted, and where:
 *  - the project's files: `atlas-code` IndexedDB, written through on every
 *    change (`lib/code/project/persist.ts`);
 *  - a checkpoint at the start of every turn: the same database;
 *  - conversations: the same database, per project;
 *  - preferences (model, permission mode, overrides, hooks, review): here,
 *    through zustand's localStorage persistence.
 *
 * The terminal is not state here: it is a stream (`lib/terminal/bus.ts`)
 * that an xterm renders, fed by the interactive shell and by everything the
 * agent and the checks run.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getWorkspace, isTextPath, type Workspace } from "@/lib/code/workspace";
import { directWorkspace, persistWorkspace, type PersistedWorkspace } from "@/lib/code/project/persist";
import { connectLocalWorkspace, type LocalWorkspace } from "@/lib/code/env/local-runner";
import { chromeIsOn, useComputer, wantsTheWeb } from "@/lib/computer/store";
import { webInChrome } from "@/lib/computer/chrome";
import { CHROME_NOTE } from "@/lib/computer/words";
import type { RunnerCreds, RunnerInfo } from "@/lib/computer/runner";
import {
  applyFileChanges,
  getCheckpoint,
  getProject,
  listCheckpoints,
  readProjectFiles,
  saveCheckpoint,
  deleteCheckpoints,
  updateProject,
  type ProjectMeta,
} from "@/lib/code/project/repo";
import {
  captureCheckpoint,
  capturePartialCheckpoint,
  planPartialRestore,
  planRestore,
  rewindConversation,
} from "@/lib/code/project/checkpoint";
import { normalizeProjectPath } from "@/lib/code/project/files";
import { needsInstall } from "@/lib/code/project/templates";
import { browserFor, hasSomethingToSee, tryPage, type ProjectPorts } from "@/lib/code/browser";
import type { AgentBrowser, RunningServer } from "@/lib/browser/agent";
import { readPage } from "@/lib/research/client";
import { runPython } from "@/lib/code/pyodide";
import { pointedText, type PointedAt } from "@/lib/workbench/context";
import { ShellManager, type ShellInfo } from "@/lib/code/tools/shells";
import { SeenFiles, type ChangeRecord } from "@/lib/code/tools";
import { runCodeTurn, type PlanDecision, type Todo, type TurnReport } from "@/lib/code/engine/turn";
import { buildRepoMap, buildSystemPrompt, expandMentions, findMentions } from "@/lib/code/engine/context";
import { loadExternalTools } from "@/lib/code/engine/external";
import { whatIsKnown } from "@/lib/code/engine/known";
import { isPicture, picturesOf, withoutPictures } from "@/lib/code/engine/pictures";
import { atlasGraph } from "@/lib/graph/atlas-graph";
import { loadNews } from "@/lib/news/client-corpus";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { netChanges, type NetChange } from "@/lib/code/engine/review";
import {
  DEFAULT_HOOKS,
  commandRules,
  decide,
  migrateHooks,
  relaxEmptyCatch,
  type Hook,
  type PermissionMode,
  type PolicyDecision,
  type ToolPolicy,
} from "@/lib/code/engine/permissions";
import type { Git } from "@/lib/code/git";
import { problemsFromVerdicts, type Problem } from "@/lib/code/problems";
import { atlasBus, codeTerminals } from "@/lib/code/terminals";
import { startJob } from "@/lib/work/jobs";
import { changesOf, codeSessions, ownChanges, takeLegacySessions, type CodeSessionMeta, type CodeSessionState } from "@/lib/code/sessions";
import { toast } from "@/components/ui/toast";
import { getModelById } from "@/lib/catalog";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import type { ChatMessage as RouterMsg } from "@/lib/router";
import { compactConversation } from "@/lib/agent-core/compact";
import type { LoopMessage, WireEvent } from "@/lib/agent-core/loop";
import { THINKING } from "@/lib/agent-core/thinking";
import type { LegacyUiEvent, TraceEvent, Verdict } from "@/lib/engine/types";
import { appendTrace, patchTraceEvent, projectUiEvents, type TraceInput } from "@/lib/engine/trace";
import { compactHistory, estimateTokens } from "@/lib/engine/context";
import { mergeRoles, type AgentRole } from "@/lib/engine/orchestrator";
import { expandTemplate, matchTemplateInput } from "@/lib/engine/templates";
import { paidUsd } from "@/lib/chat/paid";
import { diffAgainstOrigin, fingerprintAll, type FileChange } from "@/lib/github/push";
import { postSSE } from "@/lib/sse-client";
import { outputBudget } from "@/lib/chat/continuation";
import { searchFromHere } from "@/lib/research/client";
import { featureAllowed } from "@/lib/store/entitlements-store";
import { formatArgsForReview } from "@/lib/mcp/approval";

export type WsStatus = "idle" | "booting" | "ready" | "missing" | "disconnected" | "error";

/** This tab's pairing with a project's runner. Never stored beyond the tab. */
const runnerKey = (projectId: string) => `atlas-runner:${projectId}`;

export function saveRunnerCreds(projectId: string, creds: RunnerCreds): void {
  try {
    sessionStorage.setItem(runnerKey(projectId), JSON.stringify(creds));
  } catch {
    /* storage blocked: the pairing lasts until reload */
  }
}

function loadRunnerCreds(projectId: string): RunnerCreds | null {
  try {
    const raw = sessionStorage.getItem(runnerKey(projectId));
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v.url === "string" && typeof v.token === "string" ? v : null;
  } catch {
    return null;
  }
}

export type UiEvent = LegacyUiEvent;

export interface CheckpointMeta {
  id: string;
  label: string;
  ts: number;
  turnId: string | null;
  sessionId: string | null;
}

/** One open file in the editor. `value` is what is on screen, `saved` what is on disk. */
export interface EditorTab {
  path: string;
  value: string;
  saved: string;
  /** Binary files open as a notice, not as text. */
  binary?: boolean;
}

export type DevServer = RunningServer;

export interface Approval {
  id: string;
  name: string;
  args: string;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const MAX_MAP_FILES = 400;
const MAX_MAP_FILE_BYTES = 100_000;
const MAX_TABS = 12;
/** Room for one reply: enough to write a long file in a single call. */
const CODE_OUTPUT_TOKENS = 32_000;
/** The longest leaving a task waits for it to wind down. */
const HALT_MS = 8_000;
/** How often a turn at work is written down, so a closed tab loses little of it. */
const AUTOSAVE_MS = 20_000;
/** Quiet time after shell output before the files are compared with storage. */
const SHELL_SETTLE_MS = 1_200;

interface CodeState {
  status: WsStatus;
  bootNote: string;
  /** Whether commands can run here. Files never wait for it. */
  commands: "starting" | "on" | "off";
  /** Goes up whenever a file reached storage. */
  fsTick: number;
  project: ProjectMeta | null;
  /** The runner, when the project is a folder on this computer. */
  local: RunnerInfo | null;
  /** Pair this tab with the project's runner, then open it. */
  connectRunner: (creds: RunnerCreds) => Promise<void>;
  /** A server on the person's computer that was started elsewhere, made ready to be shown. */
  openPort: (port: number) => Promise<boolean>;

  trace: TraceEvent[];
  /** Projection of `trace` for the row components (kept in lockstep). */
  events: UiEvent[];
  running: boolean;
  /** When the turn at work now began. */
  startedAt: number | null;
  history: RouterMsg[];
  /** The agent's checklist for the current conversation. */
  todos: Todo[];
  /** The last turn's report. */
  report: TurnReport | null;
  /** How much the model is being sent, in characters, as of the last round. */
  contextChars: number;
  /** Waiting before asking the model again, and why. */
  waiting: { text: string; until?: number } | null;

  paths: string[];
  /** Folders made in the tree that have no files yet. */
  extraDirs: string[];
  changedMap: Record<string, "new" | "modified">;
  tabs: EditorTab[];
  activePath: string | null;
  /** A line the editor should scroll to (problems, search). */
  reveal: { path: string; line: number; nonce: number } | null;

  shells: ShellInfo[];

  servers: DevServer[];
  previewPort: number | null;
  problems: Problem[];
  /** What this conversation changed and nobody has accepted yet. */
  changes: ChangeRecord[];
  /** Up to when each file's changes were accepted. */
  kept: Record<string, number>;
  checkpoints: CheckpointMeta[];

  modelId: string;
  setModelId: (id: string) => void;
  /** "" reviews with the main model. */
  reviewerModelId: string;
  setReviewerModelId: (id: string) => void;
  verify: boolean;
  setVerify: (v: boolean) => void;
  review: boolean;
  setReview: (v: boolean) => void;

  mode: PermissionMode;
  setMode: (m: PermissionMode) => void;

  toolPolicy: ToolPolicy;
  /** null clears the override, so the tool follows the mode again. */
  setToolDecision: (tool: string, d: PolicyDecision | null) => void;
  hooks: Hook[];
  setHooks: (hooks: Hook[]) => void;

  /** A call waiting for the user's yes or no. Several can be waiting; this is the first. */
  pendingApproval: Approval | null;
  /** How many more are waiting behind it. */
  moreApprovals: number;
  resolveApproval: (allow: boolean, always?: boolean) => void;
  /** A plan waiting for approval (plan mode). */
  pendingPlan: { plan: string } | null;
  /** `said` is what of the feedback the person typed; the rest is what they pointed at. */
  resolvePlan: (decision: PlanDecision & { said?: string }) => void;
  /** A question the agent asked. */
  pendingQuestion: { question: string; options?: string[] } | null;
  answerQuestion: (answer: string) => void;
  /** Text to put back in the composer (after a conversation rewind). */
  composerDraft: string | null;
  takeComposerDraft: () => string | null;

  runCostUsd: number;
  runTokens: number;
  costCeilingUsd: number;
  setCostCeiling: (v: number) => void;

  queueSteering: (text: string, about?: readonly PointedAt[]) => void;

  sessionId: string | null;
  /** The chat the open task came from, until that is saved with it. */
  from: CodeSessionMeta["from"] | null;
  sessions: CodeSessionMeta[];
  /** The last open session per project, so reopening a project resumes it. */
  lastSession: Record<string, string>;
  openSession: (id: string) => Promise<void>;
  renameSession: (id: string, name: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;

  /** The preview's address: the chosen dev server. */
  previewUrl: string | null;
  setPreviewPort: (port: number) => void;
  dismissPreview: () => void;

  /** Open a project, on one of its tasks: by id, `"new"` for none, or the last one. */
  boot: (projectId: string, task?: string | null) => Promise<void>;
  /** Let go of the open project: stop what runs in it and forget it. */
  close: () => Promise<void>;
  refreshTree: () => Promise<void>;
  /** Every text file as it is now, by path. */
  readProject: () => Promise<Map<string, string>>;
  /** Start a command that keeps running, such as a dev server. */
  startProcess: (command: string) => Promise<void>;

  /** Open (or switch to) a file's tab, optionally at a line. */
  openFile: (path: string, line?: number) => Promise<void>;
  closeTab: (path: string) => void;
  setTabValue: (path: string, value: string) => void;
  saveTab: (path?: string) => Promise<void>;
  saveAll: () => Promise<void>;
  /** Push pending writes to storage (before export or leaving). */
  flushFiles: () => Promise<void>;

  createFile: (path: string, content?: string) => Promise<string | null>;
  /** Put files from the user's computer in the project. Returns where each went. */
  addFiles: (files: readonly File[]) => Promise<string[]>;
  createFolder: (path: string) => void;
  renamePath: (from: string, to: string) => Promise<string | null>;
  deletePath: (path: string) => Promise<void>;


  /** `context` is said to the model with the goal and not shown as the person's words. */
  runTask: (goal: string, keyHeaders: Record<string, string>, more?: { context?: string; from?: CodeSessionMeta["from"]; about?: readonly PointedAt[] }) => Promise<void>;
  stop: () => void;
  /** Stop, and wait until the turn has put its work away. */
  halt: () => Promise<void>;
  clearConversation: () => void;

  killShell: (id: string) => void;
  /** The last of what it printed. */
  shellOutput: (id: string) => string;

  /** Put files where a chat had them. Those that would replace another file go into `from-chat/`, and are returned. */
  bringIn: (files: readonly { path: string; data: Blob | string }[]) => Promise<string[]>;

  /** The session's net change per file, against what each file was before it was first changed. */
  reviewFiles: () => NetChange[];
  /** A file as it is now in the workspace, or null if it is gone. */
  readCurrent: (path: string) => Promise<string | null>;
  /** Put back some of a file's hunks, judged against the file as it is now. */
  /** Files as they were, or as part of them was. Null for one that is to go. */
  putBack: (files: readonly { path: string; to: string | null }[]) => Promise<void>;
  /** Accept the changes: they stop being listed for review. */
  acceptChanges: (paths?: string[]) => void;
  /** The files of the open project, for those that only look. */
  workspace: () => Workspace | null;
  /** Git in the open folder, when that is on the person's own computer and has it. */
  git: () => Git | null;
  /** Text files that differ from the GitHub commit the project was imported from. */
  originChanges: () => Promise<FileChange[]>;
  /** Record a publish: the project is now at that commit on that branch. */
  markPublished: (branch: string, commitSha: string) => Promise<void>;
  /** Put back the code, the conversation, or both, as they were before a turn. */
  rewind: (checkpointId: string, what: "code" | "conversation" | "both") => Promise<void>;
}

// ── Module plumbing (not reactive) ──────────────────────────────────────────

let raw: Workspace | null = null;
const COMMANDS = { starting: "starting", ready: "on", failed: "off" } as const;
/** The project last asked to boot, so a runner pairing can resume it. */
let lastBootId: string | null = null;
/** The project being opened now, and which opening it is: a later one wins. */
let booting: string | null = null;
let bootSeq = 0;
/** Settles once the turn at work has ended and is saved. */
let turnOver: Promise<void> = Promise.resolve();
let ws: PersistedWorkspace | null = null;
let shells: ShellManager | null = null;
let shellSettle: ReturnType<typeof setTimeout> | null = null;
let runtimeListeners = false;
let abortCtrl: AbortController | null = null;
/** Calls waiting for an answer, first asked first. Read-only calls run side by side, so more than one can be. */
let approvals: (Approval & { resolve: (ok: boolean) => void })[] = [];
let planResolve: ((d: PlanDecision) => void) | null = null;
let questionResolve: ((a: string) => void) | null = null;
/** Said while Atlas works, and not heard yet. */
let steeringBuf: { id: string; text: string; about: readonly PointedAt[] }[] = [];
/** What the agent has read, and which notes it has seen: per conversation. */
let seen = new SeenFiles();
let nodeV: Promise<string | undefined> | undefined;
let memoryShown = new Set<string>();

/** Text still arriving, by row, put on screen a few times a second rather than for every token. */
const pending = new Map<string, { text: string; reasoning: string; since: number; thoughtMs?: number }>();
/** Calls still being written, the same way. */
const writing = new Map<string, { name: string; args: string }>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function recomputeChanged(changes: ChangeRecord[]): Record<string, "new" | "modified"> {
  const map: Record<string, "new" | "modified"> = {};
  for (const n of netChanges(changes)) {
    if (n.after === null) continue;
    map[n.path] = n.before === null ? "new" : "modified";
  }
  return map;
}

function afterHydration(): Promise<void> {
  return new Promise((resolve) => {
    const p = (useCodeStore as any).persist;
    if (!p?.hasHydrated || p.hasHydrated()) return resolve();
    const un = p.onFinishHydration(() => {
      un?.();
      resolve();
    });
  });
}

function toMeta(cp: { id: string; label: string; ts: number; turnId: string | null; sessionId: string | null }): CheckpointMeta {
  return { id: cp.id, label: cp.label, ts: cp.ts, turnId: cp.turnId, sessionId: cp.sessionId };
}

/** A label of at most `max` characters, cut at a word boundary. */
function shortLabel(text: string, max = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Every text file in the workspace, for comparing with GitHub. */
async function readTextFiles(w: Workspace): Promise<{ path: string; content: string }[]> {
  const out: { path: string; content: string }[] = [];
  for (const { path } of await w.listFiles()) {
    if (!isTextPath(path)) continue;
    const content = await w.readFile(path).catch(() => null);
    if (content !== null) out.push({ path, content });
  }
  return out;
}

const under = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

/** Built-in slash commands that are not task templates. */
const canSee = (modelId: string): boolean => !!getModelById(modelId)?.modalities.includes("vision");

const INIT_GOAL = `Explore this project and write ATLAS.md at its root: the project's memory for future sessions. Include how to install, run, test and build it (the exact commands), the layout of the code, and conventions a newcomer would trip over. Keep it under 60 lines. If ATLAS.md already exists, improve it rather than starting over.`;

export const CODE_COMMANDS: { command: string; description: string }[] = [
  { command: "/init", description: "Explore the project and write ATLAS.md" },
  { command: "/compact", description: "Shrink the conversation to free up context" },
  { command: "/clear", description: "Start a new conversation" },
];

/** A conversation with nothing in it yet. */
const EMPTY_TASK = {
  sessionId: null,
  from: null,
  trace: [],
  events: [],
  history: [],
  todos: [],
  report: null,
  contextChars: 0,
  changes: [],
  changedMap: {},
  kept: {},
  problems: [],
} satisfies Partial<CodeState>;

/** A workspace that has not been opened yet. */
const EMPTY_WORKSPACE = {
  local: null,
  commands: "starting" as const,
  paths: [],
  extraDirs: [],
  tabs: [],
  activePath: null,
  reveal: null,
  shells: [],
  servers: [],
  previewPort: null,
  previewUrl: null,
  checkpoints: [],
  sessions: [],
} satisfies Partial<CodeState>;

export const useCodeStore = create<CodeState>()(
  persist(
    (set, get) => {
      const setTrace = (updater: (t: TraceEvent[]) => TraceEvent[]) =>
        set((s) => {
          const trace = updater(s.trace);
          if (trace === s.trace) return {};
          return { trace, events: projectUiEvents(trace) };
        });
      const pushTrace = (input: TraceInput) => setTrace((t) => appendTrace(t, input));

      const flushPending = () => {
        flushTimer = null;
        if (pending.size === 0 && writing.size === 0) return;
        setTrace((t) =>
          t.map((e) => {
            if (e.kind === "assistant") {
              const p = pending.get(e.id);
              return p && (p.text !== e.text || p.reasoning !== e.reasoning || p.thoughtMs !== e.thoughtMs)
                ? { ...e, text: p.text, reasoning: p.reasoning, thoughtMs: p.thoughtMs }
                : e;
            }
            if (e.kind === "tool" && e.status === "writing") {
              const w = writing.get(e.id);
              return w && w.args !== e.args ? { ...e, name: w.name, args: w.args } : e;
            }
            return e;
          }),
        );
      };
      const scheduleFlush = () => {
        if (flushTimer == null) flushTimer = setTimeout(flushPending, 48);
      };

      /** What tools, checks and Atlas itself print, shown in the terminal. */
      const appendTerminal = (text: string) => atlasBus.writeAgent(text);

      /** Ask the user about a call. Waits its turn when others were asked first. */
      const askApproval = (name: string, args: string) =>
        new Promise<boolean>((resolve) => {
          approvals.push({ id: uid(), name, args, resolve });
          showApproval();
        });
      const showApproval = () => {
        const [first, ...rest] = approvals;
        set({ pendingApproval: first ? { id: first.id, name: first.name, args: first.args } : null, moreApprovals: rest.length });
      };
      /** Nobody will answer now: the turn is over or was stopped. */
      const dropApprovals = () => {
        for (const a of approvals.splice(0)) a.resolve(false);
        showApproval();
      };

      const systemNote = (text: string, tone: "info" | "error" = "info") =>
        pushTrace({ kind: "system", id: uid(), text, tone });

      /** Something the person did in the workspace failed. Said once, not written into the conversation. */
      const complain = (text: string) => void toast(text, { tone: "error", durationMs: 6_000 });

      const projectId = () => get().project?.id ?? null;

      const persistSession = async () => {
        const pid = projectId();
        const { trace, events, history, modelId, mode, sessions, todos, changes, kept } = get();
        if (!pid || trace.length === 0) return;
        let id = get().sessionId;
        if (!id) {
          id = uid();
          set((s) => ({ sessionId: id, lastSession: { ...s.lastSession, [pid]: id! } }));
        }
        const existing = sessions.find((s) => s.id === id);
        const firstUser = events.find((e) => e.kind === "user") as Extract<UiEvent, { kind: "user" }> | undefined;
        const meta: CodeSessionMeta = {
          id,
          projectId: pid,
          name: existing?.name ?? (firstUser ? shortLabel(firstUser.text, 48) : "Session"),
          modelId,
          mode,
          createdAt: existing?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
          ...(existing?.from ?? get().from ? { from: existing?.from ?? get().from! } : {}),
        };
        try {
          await codeSessions.save(meta, { trace, history, todos, own: ownChanges(changes, trace), kept });
          set((s) => ({ sessions: [meta, ...s.sessions.filter((x) => x.id !== id)] }));
        } catch (e) {
          console.warn("[code] session save failed", e);
        }
      };

      const refreshCheckpoints = async () => {
        const pid = projectId();
        if (!pid) return;
        const list = await listCheckpoints(pid).catch(() => []);
        set({ checkpoints: list.map(toMeta) });
      };

      /**
       * Re-read open tabs from disk. A tab with unsaved edits keeps them; a
       * tab whose file is gone closes.
       */
      const syncTabs = async (only?: string[]) => {
        if (!ws) return;
        const next: EditorTab[] = [];
        for (const tab of get().tabs) {
          if ((only && !only.includes(tab.path)) || tab.binary) {
            next.push(tab);
            continue;
          }
          try {
            const disk = await ws.readFile(tab.path);
            if (disk === tab.saved) next.push(tab);
            else if (tab.value !== tab.saved) next.push({ ...tab, saved: disk });
            else next.push({ ...tab, value: disk, saved: disk });
          } catch {
            /* deleted: the tab goes */
          }
        }
        const active = get().activePath;
        set({
          tabs: next,
          activePath: active && next.some((t) => t.path === active) ? active : (next[next.length - 1]?.path ?? null),
        });
      };

      const recordChange = (change: ChangeRecord) => {
        set((s) => {
          const changes = [...s.changes, change];
          return { changes, changedMap: recomputeChanged(changes) };
        });
        saveSoon();
      };

      /** A hand edit belongs to the open conversation, and is kept with it. */
      let saveTimer: ReturnType<typeof setTimeout> | null = null;
      const saveSoon = () => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          saveTimer = null;
          if (get().sessionId && !get().running) void persistSession();
        }, 800);
      };

      /**
       * Shorten the conversation. The model writes the summary; when it cannot,
       * old tool output is cut instead, which never touches the user's words.
       */
      const compact = async (
        history: RouterMsg[],
        modelId: string,
        headers: Record<string, string>,
        signal: AbortSignal,
        note: string,
      ): Promise<RouterMsg[]> => {
        const beforeTokens = estimateTokens(history);
        const window = getModelById(modelId)?.contextWindow ?? 128_000;
        const ask = async (system: string, user: string) => {
          let text = "";
          for await (const ev of postSSE<WireEvent>(
            "/api/v1/router/chat",
            { modelId, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.2, maxTokens: 4_000, thinkingTokens: THINKING.aside, freeSwap: true },
            signal,
            headers,
          )) {
            if (ev.type === "delta") text += ev.text;
            else if (ev.type === "error") throw new Error(ev.message);
          }
          return text;
        };
        const files = [...new Set(get().changes.map((c) => c.path))];
        const { todos } = get();
        const written = await compactConversation(history as LoopMessage[], {
          ask,
          maxChars: Math.floor(window * 3 * 0.6),
          facts: () =>
            [
              files.length ? `Files changed in this session:\n${files.map((f) => `- ${f}`).join("\n")}` : "",
              todos.length ? `Checklist:\n${todos.map((t) => `- [${t.status === "completed" ? "x" : " "}] ${t.content}`).join("\n")}` : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
        });
        const next = (written as RouterMsg[] | null) ?? compactHistory(history, { keepLastTurns: 6 }).history;
        const afterTokens = estimateTokens(next);
        if (next === history || afterTokens >= beforeTokens) return history;
        set({ history: next });
        // The files it had read are no longer in front of it.
        seen = new SeenFiles();
        pushTrace({ kind: "compaction", id: uid(), beforeTokens, afterTokens, note });
        return next;
      };

      /** Asked once: the browser runtime's Node moves with its own releases, not ours. */
      const nodeVersion = async (): Promise<string | undefined> => {
        // Not worth holding a turn up for: the next one will know.
        if (raw?.kind !== "webcontainer" || get().commands !== "on") return undefined;
        nodeV ??= raw.exec("node -v", undefined, 15_000).then(
          (r) => /v\d+[\d.]*/.exec(r.output)?.[0],
          () => undefined,
        );
        return nodeV;
      };

      const loadSessionState = (state: CodeSessionState) => {
        memoryShown = new Set();
        const changes = changesOf(state);
        // What it wrote is in the conversation, so it still knows those files.
        // An edit by hand since then is noticed, because the text differs.
        seen = new SeenFiles();
        for (const c of changes) {
          if (c.tool === "editor" || c.tool === "restore") continue;
          if (c.after === null) seen.delete(c.path);
          else seen.add(c.path, c.after);
        }
        set({
          trace: state.trace,
          events: projectUiEvents(state.trace),
          history: state.history,
          todos: state.todos ?? [],
          report: null,
          contextChars: 0,
          changes,
          changedMap: recomputeChanged(changes),
          kept: state.kept ?? {},
          problems: [],
        });
      };

      /** A command somebody typed printed something: once it goes quiet, save what it changed. */
      const settleSoon = () => {
        if (shellSettle) clearTimeout(shellSettle);
        shellSettle = setTimeout(() => {
          shellSettle = null;
          void ws?.reconcile();
        }, SHELL_SETTLE_MS);
      };
      const addServer = (port: number, url: string, local: boolean): DevServer => {
        const server: DevServer = { port, url, ...(local && { own: `http://localhost:${port}` }) };
        set((s) => ({ servers: [...s.servers.filter((x) => x.port !== port), server].sort((a, b) => a.port - b.port) }));
        return server;
      };
      /** Servers that start and end in a workspace are known here, as long as it is the one that is open. */
      const hearServers = (w: Workspace) => {
        const local = w.kind === "local";
        const current = () => (local ? raw === w : raw?.kind !== "local");
        w.onServerReady((port, url) => {
          if (!current()) return;
          addServer(port, url, local);
          set({ previewPort: port, previewUrl: url });
          appendTerminal(`[server ready on port ${port}]\n`);
        });
        w.onPort((port, type, url) => {
          if (!current()) return;
          if (type === "open") {
            shells?.portOpened(port);
            addServer(port, url, local);
            return;
          }
          shells?.portClosed(port);
          set((s) => {
            const servers = s.servers.filter((x) => x.port !== port);
            const gone = s.previewPort === port;
            return { servers, ...(gone ? { previewPort: servers[0]?.port ?? null, previewUrl: servers[0]?.url ?? null } : {}) };
          });
        });
      };
      /** The person's terminals run in this workspace from now on, where it has a shell. */
      const connectTerminals = (w: Workspace) =>
        codeTerminals.connect(
          w.kind === "memory"
            ? null
            : async (onData, size) => {
                let typed = false;
                const session = await w.openShell((data) => {
                  onData(data);
                  if (typed) settleSoon();
                }, size);
                return (
                  session && {
                    ...session,
                    write: (data) => {
                      if (/[\r\n]/.test(data)) typed = true;
                      session.write(data);
                    },
                  }
                );
              },
        );

      return {
        status: "idle",
        bootNote: "",
        commands: "starting",
        fsTick: 0,
        project: null,
        local: null,
        async openPort(port) {
          if (get().servers.some((s) => s.port === port)) return true;
          if (raw?.kind !== "local") return false;
          const w = raw as LocalWorkspace;
          const url = await w.openPort(port).catch(() => null);
          if (!url || raw !== w) return false;
          addServer(port, url, true);
          return true;
        },
        async connectRunner(creds) {
          const pid = get().project?.id ?? null;
          const target = pid ?? lastBootId;
          if (!target) return;
          saveRunnerCreds(target, creds);
          set({ status: "idle", project: null });
          await get().boot(target);
        },
        trace: [],
        events: [],
        running: false,
        startedAt: null,
        history: [],
        todos: [],
        report: null,
        contextChars: 0,
        waiting: null,
        paths: [],
        extraDirs: [],
        changedMap: {},
        tabs: [],
        activePath: null,
        reveal: null,
        shells: [],
        servers: [],
        previewPort: null,
        problems: [],
        changes: [],
        kept: {},
        checkpoints: [],

        modelId: "",
        setModelId: (id) => set({ modelId: id }),
        reviewerModelId: "",
        setReviewerModelId: (id) => set({ reviewerModelId: id }),
        verify: true,
        setVerify: (v) => set({ verify: v }),
        review: false,
        setReview: (v) => set({ review: v }),

        mode: "acceptEdits",
        setMode: (m) => set({ mode: m }),

        toolPolicy: {},
        setToolDecision: (tool, d) =>
          set((s) => {
            const next = { ...s.toolPolicy };
            if (d) next[tool] = d;
            else delete next[tool];
            return { toolPolicy: next };
          }),
        hooks: DEFAULT_HOOKS,
        setHooks: (hooks) => set({ hooks }),

        pendingApproval: null,
        moreApprovals: 0,
        resolveApproval(allow, always) {
          const pa = approvals.shift();
          if (!pa) return;
          if (allow && always) {
            // A command is allowed by its family (`npm test`, any arguments), not
            // every command: "always" for one test run must not mean `rm`.
            let keys = [pa.name];
            if (pa.name === "bash") {
              try {
                keys = commandRules(String(JSON.parse(pa.args).command ?? ""));
              } catch {
                keys = [];
              }
            }
            set((s) => ({ toolPolicy: { ...s.toolPolicy, ...Object.fromEntries(keys.map((k) => [k, "allow" as const])) } }));
          }
          pa.resolve(allow);
          // "Always" may have answered some of the ones behind it too.
          if (allow && always) {
            const { mode, toolPolicy } = get();
            approvals = approvals.filter((a) => {
              if (decide(mode, a.name, toolPolicy, { args: a.args, local: !!get().project?.local }) !== "allow") return true;
              a.resolve(true);
              return false;
            });
          }
          showApproval();
        },

        pendingPlan: null,
        resolvePlan(decision) {
          if (!get().pendingPlan) return;
          set({ pendingPlan: null });
          setTrace((t) =>
            t.map((e) =>
              e.kind === "plan" && e.status === "pending"
                ? { ...e, status: decision.approved ? "approved" : "rejected", feedback: decision.said ?? decision.feedback, ...(decision.approved && decision.plan ? { plan: decision.plan } : {}) }
                : e,
            ),
          );
          planResolve?.(decision);
          planResolve = null;
        },

        pendingQuestion: null,
        answerQuestion(answer) {
          const q = get().pendingQuestion;
          if (!q) return;
          set({ pendingQuestion: null });
          setTrace((t) => t.map((e) => (e.kind === "question" && e.answer == null ? { ...e, answer } : e)));
          questionResolve?.(answer);
          questionResolve = null;
        },

        composerDraft: null,
        takeComposerDraft() {
          const d = get().composerDraft;
          if (d !== null) set({ composerDraft: null });
          return d;
        },

        runCostUsd: 0,
        runTokens: 0,
        costCeilingUsd: 0,
        setCostCeiling: (v) => set({ costCeilingUsd: Math.max(0, v) }),

        queueSteering(text, about = []) {
          const clean = text.trim();
          if ((!clean && !about.length) || !get().running) return;
          const id = uid();
          steeringBuf.push({ id, text: clean, about });
          pushTrace({ kind: "steering", id, text: clean, ...(about.length ? { about: about.map((a) => a.label) } : {}) });
        },

        sessionId: null,
        from: null,
        sessions: [],
        lastSession: {},

        async openSession(id) {
          if (get().running) return;
          const loaded = await codeSessions.load(id).catch(() => null);
          if (!loaded) return;
          loadSessionState(loaded.state);
          set((s) => ({
            sessionId: id,
            lastSession: { ...s.lastSession, [loaded.meta.projectId]: id },
            pendingPlan: null,
            pendingQuestion: null,
          }));
          if (loaded.meta.modelId && getModelById(loaded.meta.modelId)) set({ modelId: loaded.meta.modelId });
        },

        async renameSession(id, name) {
          const clean = name.trim();
          if (!clean) return;
          set((s) => ({ sessions: s.sessions.map((m) => (m.id === id ? { ...m, name: clean } : m)) }));
          await codeSessions.rename(id, clean).catch(() => {});
        },

        async deleteSession(id) {
          if (get().sessionId === id) {
            await get().halt();
            get().clearConversation();
          }
          set((s) => ({ sessions: s.sessions.filter((m) => m.id !== id) }));
          const task = `code:${get().project?.id}:${id}`;
          for (const what of ["points", "files"]) void import("@/lib/hooks/use-unsent").then((m) => m.forgetUnsent(`${task}:${what}`)).catch(() => {});
          await codeSessions.remove(id).catch(() => {});
        },

        previewUrl: null,
        setPreviewPort(port) {
          const server = get().servers.find((s) => s.port === port);
          if (server) set({ previewPort: port, previewUrl: server.url });
        },
        dismissPreview: () => set({ previewUrl: null, previewPort: null }),

        async boot(pid, task) {
          const st = get();
          if (booting === pid) return;
          if (st.project?.id === pid && st.status === "ready") return;
          booting = pid;
          const mine = (bootSeq += 1);
          /** Another project was opened meanwhile. */
          const left = () => mine !== bootSeq;
          try {
            // One workspace at a time: what runs in the project being left stops with it.
            await get().halt();
            if (left()) return;
            // No workspace until the new one is up, or a write could land in the old one.
            ws = null;
            if (raw?.kind === "local") {
              (raw as LocalWorkspace).leave();
              raw = null;
            }
            set({ status: "booting", bootNote: "", project: null, ...EMPTY_TASK, ...EMPTY_WORKSPACE });
            const meta = await getProject(pid);
            if (left()) return;
            if (!meta) {
              set({ status: "missing", bootNote: "This project is not in this browser." });
              return;
            }
            lastBootId = pid;
            set({ project: meta });

            // What was said comes first: it can be read while the workspace starts.
            await afterHydration();
            // Sessions saved by the old localStorage driver join the first project opened.
            for (const legacy of takeLegacySessions(pid)) await codeSessions.save(legacy.meta, legacy.state).catch(() => {});
            const list = await codeSessions.list(pid).catch(() => []);
            if (left()) return;
            set({ sessions: list });
            const wanted = task === "new" ? undefined : [task, get().lastSession[pid]].find((id) => id && list.some((s) => s.id === id));
            if (wanted) await get().openSession(wanted);
            await refreshCheckpoints();
            if (left()) return;

            codeTerminals.reset();
            let files: Record<string, import("@/lib/code/project/files").FileContent> = {};
            let note = "";
            let local: RunnerInfo | null = null;
            if (meta.local) {
              // A folder on this computer: its runner, paired in this tab.
              const creds = loadRunnerCreds(pid);
              if (!creds) {
                set({ status: "disconnected", bootNote: "This tab is not connected to your computer yet." });
                return;
              }
              try {
                const lw = await connectLocalWorkspace(creds);
                if (lw.info.root !== meta.local.root) {
                  set({ status: "disconnected", bootNote: `The helper is running for ${lw.info.root}. Start it for ${meta.local.root}.` });
                  return;
                }
                raw = lw;
                local = lw.info;
                hearServers(lw);
                void useComputer.getState().connect(creds).catch(() => {});
              } catch (e) {
                set({ status: "disconnected", bootNote: (e as Error).message });
                return;
              }
              ws = directWorkspace(raw);
              note = `${local.root}${local.readOnly ? ", read-only" : local.noExec ? ", no commands" : ""}`;
            } else {
              files = await readProjectFiles(pid);
              if (left()) return;
              raw = getWorkspace();
              await raw.reset(files);
              ws = persistWorkspace(raw, files, (c) => applyFileChanges(pid, c), {
                onError: (e) => complain(`Could not save a file to browser storage: ${(e as Error).message}`),
              });
            }
            // Commands, Python and the agent all change files; whatever reaches
            // storage refreshes the tree and the open tabs.
            ws.onPersisted((changed) => {
              void get().refreshTree();
              set((s) => ({ fsTick: s.fsTick + 1 }));
              if (!get().running) void syncTabs(changed ?? undefined);
            });
            shells?.killAll();
            shells = new ShellManager(() => ws!, appendTerminal);
            shells.subscribe((list) => set({ shells: list }));
            if (!runtimeListeners && raw.kind !== "local") {
              runtimeListeners = true;
              getWorkspace().onRuntime((state) => {
                if (raw?.kind === "local") return;
                set({ commands: COMMANDS[state] });
                // One that came late after all gives the terminal its chance too.
                if (state === "failed") codeTerminals.connect(null);
                else if (raw && codeTerminals.get().place === "none") connectTerminals(raw);
              });
              hearServers(raw);
            }
            void updateProject(pid, { openedAt: Date.now() });
            atlasBus.clear();
            await get().refreshTree();
            const first = ["README.md", "ATLAS.md"].find((p) => get().paths.includes(p)) ?? get().paths[0];
            if (first) await get().openFile(first);
            if (left()) return;
            set({
              local,
              status: "ready",
              bootNote: note,
              commands: local ? (local.noExec ? "off" : "on") : COMMANDS[getWorkspace().runtime],
            });
            connectTerminals(raw);

            // Dependencies are not saved with the project; put them back.
            if (raw.kind === "webcontainer" && files["package.json"] !== undefined) {
              const pkg = typeof files["package.json"] === "string" ? files["package.json"] : null;
              if (needsInstall(pkg, false)) {
                appendTerminal("Installing dependencies (they are not saved with the project)…\n");
                await shells.start("npm install");
              }
            }
          } catch (e) {
            if (!left()) set({ status: "error", bootNote: (e as Error).message });
          } finally {
            if (!left()) booting = null;
          }
        },

        async close() {
          bootSeq += 1;
          booting = null;
          await get().halt();
          shells?.killAll();
          codeTerminals.reset();
          ws = null;
          set({ status: "idle", bootNote: "", project: null, ...EMPTY_TASK, ...EMPTY_WORKSPACE });
        },

        async refreshTree() {
          if (!ws) return;
          const files = await ws.listFiles();
          const paths = files.map((f) => f.path);
          // A folder made in the tree stops being "extra" once it has a file.
          set((s) => ({ paths, extraDirs: s.extraDirs.filter((d) => !paths.some((p) => under(p, d))) }));
        },

        async readProject() {
          return new Map(ws ? (await readTextFiles(ws)).map((f) => [f.path, f.content]) : []);
        },

        async startProcess(command) {
          await shells?.start(command);
        },

        async openFile(path, line) {
          if (!ws) return;
          const existing = get().tabs.find((t) => t.path === path);
          if (!existing) {
            let tab: EditorTab;
            if (!isTextPath(path)) {
              tab = { path, value: "", saved: "", binary: true };
            } else {
              try {
                const content = await ws.readFile(path);
                tab = { path, value: content, saved: content };
              } catch (e) {
                complain(`Could not open ${path}: ${(e as Error).message}`);
                return;
              }
            }
            set((s) => {
              let tabs = [...s.tabs, tab];
              // Over the limit, the oldest tab without unsaved edits closes.
              if (tabs.length > MAX_TABS) {
                const drop = tabs.find((t) => t.path !== path && t.value === t.saved);
                if (drop) tabs = tabs.filter((t) => t !== drop);
              }
              return { tabs };
            });
          }
          set({ activePath: path, ...(line ? { reveal: { path, line, nonce: Date.now() } } : {}) });
        },

        closeTab(path) {
          set((s) => {
            const i = s.tabs.findIndex((t) => t.path === path);
            if (i < 0) return {};
            const tabs = s.tabs.filter((t) => t.path !== path);
            const activePath = s.activePath === path ? (tabs[Math.min(i, tabs.length - 1)]?.path ?? null) : s.activePath;
            return { tabs, activePath };
          });
        },

        setTabValue(path, value) {
          set((s) => ({ tabs: s.tabs.map((t) => (t.path === path ? { ...t, value } : t)) }));
        },

        async saveTab(path) {
          const target = path ?? get().activePath;
          const tab = get().tabs.find((t) => t.path === target);
          if (!ws || !tab || tab.binary || tab.value === tab.saved) return;
          await ws.writeFile(tab.path, tab.value);
          recordChange({ id: uid(), path: tab.path, before: tab.saved, after: tab.value, tool: "editor", ts: Date.now() });
          set((s) => ({ tabs: s.tabs.map((t) => (t.path === tab.path ? { ...t, saved: tab.value } : t)) }));
        },

        async saveAll() {
          for (const t of get().tabs) if (t.value !== t.saved) await get().saveTab(t.path);
        },

        async flushFiles() {
          await ws?.flush();
        },

        async createFile(input, content = "") {
          if (!ws) return null;
          let path: string;
          try {
            path = normalizeProjectPath(input);
          } catch (e) {
            complain((e as Error).message);
            return null;
          }
          if (await ws.exists(path)) {
            await get().openFile(path);
            return path;
          }
          await ws.writeFile(path, content);
          recordChange({ id: uid(), path, before: null, after: content, tool: "editor", ts: Date.now() });
          await get().refreshTree();
          await get().openFile(path);
          return path;
        },

        async addFiles(files) {
          if (!ws) return [];
          const out: string[] = [];
          // A page or an app given to an empty project is the project, and not something put beside it.
          const all = !(await ws.listFiles()).length && files.some((f) => /^package\.json$|\.html?$/i.test(f.name));
          const folder = all ? "" : "uploads/";
          for (const f of files) {
            const clean = f.name.replace(/[\\/:*?"<>|]+/g, "-").replace(/^\.+/, "") || "file";
            const dot = clean.lastIndexOf(".");
            const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
            let path = `${folder}${clean}`;
            for (let n = 2; await ws.exists(path); n++) path = `${folder}${stem}-${n}${ext}`;
            const text = isTextPath(path);
            const content = text ? await f.text() : new Uint8Array(await f.arrayBuffer());
            await ws.writeFile(path, content);
            recordChange({ id: uid(), path, before: null, after: text ? (content as string) : null, tool: "editor", ts: Date.now() });
            out.push(path);
          }
          await get().refreshTree();
          return out;
        },

        async bringIn(files) {
          if (!ws) return [];
          const moved: string[] = [];
          for (const f of files) {
            let path: string;
            try {
              path = normalizeProjectPath(f.path);
            } catch {
              continue;
            }
            const text = typeof f.data === "string" || isTextPath(path);
            const content = typeof f.data === "string" ? f.data : text ? await f.data.text() : new Uint8Array(await f.data.arrayBuffer());
            if (await ws.exists(path)) {
              if (typeof content === "string" && (await ws.readFile(path).catch(() => null)) === content) continue;
              if (!path.startsWith(".atlas/")) {
                moved.push(path);
                path = `from-chat/${path}`;
              }
            }
            await ws.writeFile(path, content);
          }
          await get().refreshTree();
          return moved;
        },

        createFolder(input) {
          let dir: string;
          try {
            dir = normalizeProjectPath(input);
          } catch {
            return;
          }
          set((s) => (s.extraDirs.includes(dir) ? {} : { extraDirs: [...s.extraDirs, dir] }));
        },

        async renamePath(fromInput, toInput) {
          if (!ws) return null;
          let from: string;
          let to: string;
          try {
            from = normalizeProjectPath(fromInput);
            to = normalizeProjectPath(toInput);
          } catch (e) {
            complain((e as Error).message);
            return null;
          }
          if (from === to) return to;
          const moving = get().paths.filter((p) => under(p, from));
          if (!moving.length) {
            // An empty folder made in the tree.
            set((s) => ({ extraDirs: s.extraDirs.map((d) => (d === from ? to : d)) }));
            return to;
          }
          if (get().paths.some((p) => under(p, to))) {
            complain(`${to} already exists.`);
            return null;
          }
          for (const p of moving) {
            const target = to + p.slice(from.length);
            const content = await ws.readRaw(p);
            await ws.writeFile(target, content);
            await ws.deleteFile(p);
            const text = typeof content === "string" ? content : null;
            recordChange({ id: uid(), path: p, before: text, after: null, tool: "editor", ts: Date.now() });
            recordChange({ id: uid(), path: target, before: null, after: text, tool: "editor", ts: Date.now() });
          }
          set((s) => ({
            tabs: s.tabs.map((t) => (under(t.path, from) ? { ...t, path: to + t.path.slice(from.length) } : t)),
            activePath: s.activePath && under(s.activePath, from) ? to + s.activePath.slice(from.length) : s.activePath,
          }));
          await get().refreshTree();
          return to;
        },

        async deletePath(input) {
          if (!ws) return;
          const target = input.replace(/\/+$/, "");
          const doomed = get().paths.filter((p) => under(p, target));
          for (const p of doomed) {
            const before = isTextPath(p) ? await ws.readFile(p).catch(() => null) : null;
            await ws.deleteFile(p).catch(() => {});
            recordChange({ id: uid(), path: p, before, after: null, tool: "editor", ts: Date.now() });
          }
          set((s) => ({
            extraDirs: s.extraDirs.filter((d) => !under(d, target)),
            tabs: s.tabs.filter((t) => !under(t.path, target)),
            activePath: s.activePath && under(s.activePath, target) ? (s.tabs.find((t) => !under(t.path, target))?.path ?? null) : s.activePath,
          }));
          await get().refreshTree();
        },

        async runTask(rawGoal, keyHeaders, more) {
          const pid = projectId();
          const w = ws;
          if (!w || !pid || !shells || get().running || !rawGoal.trim()) return;
          const modelId = get().modelId;
          if (!modelId) return;

          const typed = rawGoal.trim();
          if (typed === "/clear") return get().clearConversation();
          let over = () => {};
          const begin = () => void (turnOver = new Promise((resolve) => (over = resolve)));
          if (typed === "/compact") {
            begin();
            const before = get().history;
            abortCtrl = new AbortController();
            set({ running: true, startedAt: Date.now(), waiting: { text: "Summarising the conversation" } });
            try {
              const after = await compact(before, modelId, keyHeaders, abortCtrl.signal, "compacted on request");
              if (after === before) systemNote("Nothing to compact yet.");
              else await persistSession();
            } catch (e) {
              if ((e as Error).name !== "AbortError") systemNote(`Could not compact: ${(e as Error).message}`, "error");
            } finally {
              abortCtrl = null;
              set({ running: false, startedAt: null, waiting: null });
              over();
            }
            return;
          }
          const tmpl = matchTemplateInput(typed);
          const goal = typed.startsWith("/init") ? INIT_GOAL : tmpl ? expandTemplate(tmpl.template, tmpl.arg) : typed;

          // Unsaved edits in the editor are the user's latest word: save them
          // first, or the agent edits a file the user is still changing.
          await get().saveAll();

          steeringBuf = [];
          const turnId = uid();
          const changeMark = get().changes.length;
          const turnVerdicts: Verdict[] = [];
          begin();
          if (more?.from) set({ from: more.from });
          set({ running: true, startedAt: Date.now(), runCostUsd: 0, runTokens: 0, report: null, problems: [] });

          const isLocal = !!get().project?.local;
          const turnSession = get().sessionId;
          const turnHistory = get().history.length;
          // Checkpoint before anything changes: the files, and how far the
          // conversation had got. A folder on this computer is not copied
          // whole; its checkpoint is made from the turn's edits afterwards.
          if (!isLocal) try {
            await w.flush();
            await w.reconcile();
            const cp = captureCheckpoint({
              id: uid(),
              projectId: pid,
              sessionId: get().sessionId,
              turnId,
              label: shortLabel(typed),
              files: await readProjectFiles(pid),
              historyLength: get().history.length,
            });
            await saveCheckpoint(cp);
            await refreshCheckpoints();
          } catch (e) {
            systemNote(`No checkpoint for this turn: ${(e as Error).message}`, "error");
          }

          pushTrace({ kind: "user", id: turnId, text: rawGoal, ...(more?.about?.length ? { about: more.about.map((a) => a.label) } : {}) });
          // Listed and kept from its first message, not from its first answer:
          // a reload during a long turn must not lose the turn.
          await persistSession();
          const autosave = setInterval(() => void persistSession(), AUTOSAVE_MS);
          abortCtrl = new AbortController();
          const signal = abortCtrl.signal;
          // What it is called in the lists, until then the start of the request. A name the person gave stays.
          const named = get().sessionId;
          const first = () => get().sessions.find((s) => s.id === named)?.name === shortLabel(rawGoal, 48);
          if (!turnSession && named && rawGoal.length > 24)
            void import("@/lib/chat/session/title")
              .then(({ generateTitle }) => generateTitle((body) => postSSE<WireEvent>("/api/v1/router/chat", { ...body, freeSwap: true }, AbortSignal.timeout(45_000), keyHeaders), modelId, rawGoal, ""))
              .then((name) => (name && first() ? get().renameSession(named, name) : undefined))
              .catch(() => undefined);
          let browser: AgentBrowser | undefined;

          try {
            const listed = await w.listFiles();
            const paths = listed.map((f) => f.path);

            // Between-turn compaction near the context window.
            let history = get().history;
            const ctxWindow = getModelById(modelId)?.contextWindow ?? 128_000;
            if (estimateTokens(history) > ctxWindow * 0.6) {
              set({ waiting: { text: "Summarising the conversation to make room" } });
              history = await compact(history, modelId, keyHeaders, signal, "compacted near the context limit");
              set({ waiting: null });
            }
            const { content: typedMessage, attached } = await expandMentions(goal, paths, (p) => w.readFile(p).catch(() => null));
            const message = [typedMessage, pointedText(more?.about ?? []), more?.context].filter(Boolean).join("\n\n");
            for (const p of attached) seen.add(p, await w.readFile(p).catch(() => undefined));
            const env = await getRouteEnv().catch(() => null);
            const pictures = canSee(modelId) ? await picturesOf(findMentions(goal, paths), (p) => w.readRaw(p)) : [];

            // Project notes, the repository map and sub-agent roles.
            const notes = await w.readFile("ATLAS.md").catch(() => null);
            const mapFiles = await Promise.all(
              listed.slice(0, MAX_MAP_FILES).map(async (f) => ({
                path: f.path,
                content: isTextPath(f.path) && f.size <= MAX_MAP_FILE_BYTES ? await w.readFile(f.path).catch(() => undefined) : undefined,
              })),
            );
            const subagents = featureAllowed("chatSubagents");
            let roles: Record<string, AgentRole> = subagents ? mergeRoles([]) : {};
            const agentFiles = subagents ? paths.filter((p) => p.startsWith(".atlas/agents/") && p.endsWith(".md")) : [];
            if (agentFiles.length) {
              const loaded = await Promise.all(agentFiles.map(async (path) => ({ path, content: await w.readFile(path).catch(() => "") })));
              roles = mergeRoles(loaded.filter((f) => f.content));
            }

            const known = await whatIsKnown({ projectId: pid, name: get().project?.name ?? "project", asked: goal, modelId }).catch(() => null);
            const { github, atlasTools } = useSettingsStore.getState();
            const mayRun = (command: string) => decide(get().mode, "bash", get().toolPolicy, { args: JSON.stringify({ command }), local: isLocal });
            const project: ProjectPorts = {
              files: () => get().readProject(),
              servers: () => get().servers,
              commands: () => get().commands !== "off" && !get().local?.noExec && !get().local?.readOnly,
              freely: () => !isLocal || mayRun("npm run dev") === "allow",
              local: isLocal,
              at: async (port) => ((await get().openPort(port)) ? (get().servers.find((s) => s.port === port) ?? null) : null),
              permit: (ask) => askApproval("chrome", JSON.stringify(ask)),
              // Whoever installed them: each leaves a note of its own.
              installed: async (dir) => (await Promise.all(["package-lock.json", "modules.yaml", "yarn-integrity", "yarn-state.yml"].map((f) => w.exists(`${dir ? `${dir}/` : ""}node_modules/.${f}`)))).some(Boolean),
              async start(command) {
                // On the person's computer it is a command like any other.
                const may = isLocal ? mayRun(command) : "allow";
                if (may === "plan" || may === "deny") throw new Error("The project's server is not running, and commands may not be run now.");
                if (may === "ask" && !(await askApproval("bash", JSON.stringify({ command, description: "Start the project's server" })))) throw new Error("The person did not allow starting the project's server.");
                return shells!.start(command);
              },
              shell: (id) => {
                const s = shells!.list().find((x) => x.id === id);
                return s ? { status: s.status, tail: shells!.tail(id) } : null;
              },
              shells: () => shells!.list(),
              read: readPage,
            };
            const inChrome = chromeIsOn();
            if (hasSomethingToSee(paths, goal) || (inChrome && (wantsTheWeb(goal) || webInChrome()))) browser = browserFor(pid, project, signal);
            const own = browser;
            const external = await loadExternalTools({
              about: goal,
              toSearch: known?.toSearch,
              memoryTool: known?.memoryTool,
              githubToken: github ? useKeysStore.getState().githubKey : undefined,
              atlas: atlasTools ? { graph: atlasGraph, news: loadNews, routeEnv: env ?? undefined } : undefined,
              browser,
              web: true,
              search: searchFromHere,
              signal,
              requestApproval: (p) => askApproval(p.toolName, formatArgsForReview(p.args)),
            }).catch(() => null);

            const system = buildSystemPrompt({
              projectName: get().project?.name ?? "project",
              runtime: raw?.kind ?? "memory",
              local: get().local
                ? {
                    root: get().local!.root,
                    platform: get().local!.platform,
                    git: get().local!.git,
                    readOnly: get().local!.readOnly,
                    noExec: get().local!.noExec,
                  }
                : undefined,
              mode: get().mode,
              node: await nodeVersion(),
              notes,
              repoMap: buildRepoMap(mapFiles),
              shells: shells.describeRunning(),
              roles: Object.values(roles).map((r) => ({ id: r.id, name: r.name, readonly: r.readonly })),
              browser: !!browser && !!external,
              extra: [...(known?.promptBlocks ?? []), ...(external?.promptBlocks ?? []), ...(browser && inChrome ? [CHROME_NOTE] : [])],
            });

            // Everything a turn waits on can be stopped, but one that does not
            // let go in time must not leave the workspace busy for good.
            const letGo = new Promise<never>((_, reject) =>
              signal.addEventListener(
                "abort",
                () => setTimeout(() => reject(new DOMException("Aborted", "AbortError")), 5_000),
                { once: true },
              ),
            );
            const turn = runCodeTurn(
              {
                startHelper: (title) => startJob(`code:${get().sessionId}`, { kind: "helper", title }, signal),
                stream: (mid, messages, tools, own) =>
                  postSSE<WireEvent>(
                    "/api/v1/router/chat",
                    {
                      modelId: mid,
                      messages: canSee(mid) ? messages : withoutPictures(messages, true),
                      // A free model that stays silent may be stood in for by another free one.
                      freeSwap: true,
                      thinkingTokens: THINKING.step,
                      temperature: 0.2,
                      maxTokens: outputBudget(getModelById(mid)?.maxOutput, CODE_OUTPUT_TOKENS),
                      ...(tools?.length ? { tools, toolChoice: "auto" } : {}),
                    },
                    own ?? signal,
                    keyHeaders,
                  ),
                ws: w,
                shells,
                seen,
                memoryShown,
                onTerminal: appendTerminal,
                // A real machine has its own Python, through the shell.
                runPython: isLocal ? undefined : (code) => runPython(code, w),
                externalTool: external?.run,
                externalToolDefs: external?.defs,
                tryPage: own && ((changed) => tryPage(changed, own, project, signal)),
                askUser: (q) =>
                  new Promise<string>((resolve) => {
                    questionResolve = resolve;
                    set({ pendingQuestion: q });
                    pushTrace({ kind: "question", id: uid(), question: q.question, options: q.options });
                  }),
                approvePlan: (plan) =>
                  new Promise<PlanDecision>((resolve) => {
                    planResolve = resolve;
                    set({ pendingPlan: { plan } });
                    pushTrace({ kind: "plan", id: uid(), plan, status: "pending" });
                  }),
                requestApproval: (name, args) => askApproval(name, args),
                fallbackModels: (id) => fallbackModelsFor(id, env),
                costOf: paidUsd,
                uid,
              },
              {
                message: !canSee(modelId) && findMentions(goal, paths).some(isPicture) ? `${message}\n\n(You cannot see pictures. Say so if the task depends on them.)` : message,
                pictures,
                history: history as LoopMessage[],
                system,
                projectName: get().project?.name ?? "project",
                modelId,
                getMode: () => get().mode,
                setMode: (m) => set({ mode: m }),
                // Read at every call: "always allow" counts from the moment it is given.
                get policy() {
                  return get().toolPolicy;
                },
                hooks: get().hooks,
                roles,
                verify: get().verify,
                review: get().review,
                reviewerModelId: get().reviewerModelId || undefined,
                costCeilingUsd: get().costCeilingUsd,
                drainSteering: () =>
                  steeringBuf.splice(0).map(({ text, about }) => ({
                    role: "user" as const,
                    content: `[The user added, while you were working]: ${[text, pointedText(about)].filter(Boolean).join("\n\n")}`,
                  })),
                signal,
                onEvent: (ev) => {
                  switch (ev.type) {
                    case "assistant_start":
                      if (get().waiting) set({ waiting: null });
                      pending.set(ev.id, { text: "", reasoning: "", since: Date.now() });
                      pushTrace({ kind: "assistant", id: ev.id, text: "", reasoning: "", streaming: true });
                      break;
                    case "text_rewind": {
                      const p = pending.get(ev.id);
                      if (p) Object.assign(p, { text: ev.content, reasoning: "" });
                      scheduleFlush();
                      break;
                    }
                    case "waiting":
                      set({ waiting: { text: ev.text, until: ev.until } });
                      break;
                    case "model":
                      if (ev.text) systemNote(ev.text);
                      break;
                    case "compacted":
                      pushTrace({
                        kind: "compaction",
                        id: uid(),
                        beforeTokens: Math.ceil(ev.before / 4),
                        afterTokens: Math.ceil(ev.after / 4),
                        note: "earlier steps summarised to make room",
                      });
                      break;
                    case "agent_step":
                      setTrace((t) =>
                        patchTraceEvent(t, ev.id, (e) => (e.kind === "tool" ? { ...e, steps: [...(e.steps ?? []), ev.step].slice(-200) } : e)),
                      );
                      break;
                    case "text": {
                      if (get().waiting) set({ waiting: null });
                      const p = pending.get(ev.id);
                      if (p) {
                        if (p.reasoning) p.thoughtMs ??= Date.now() - p.since;
                        p.text += ev.delta;
                      }
                      scheduleFlush();
                      break;
                    }
                    case "reasoning": {
                      if (get().waiting) set({ waiting: null });
                      const p = pending.get(ev.id);
                      if (p) p.reasoning += ev.delta;
                      scheduleFlush();
                      break;
                    }
                    case "assistant_done": {
                      const p = pending.get(ev.id);
                      pending.delete(ev.id);
                      if (p?.reasoning) p.thoughtMs ??= Date.now() - p.since;
                      // A round that only called tools leaves no row behind.
                      if (p && !p.text.trim() && !p.reasoning.trim()) {
                        setTrace((t) => t.filter((e) => e.id !== ev.id));
                        if (!ev.promptTokens && !ev.completionTokens) break;
                      }
                      setTrace((t) =>
                        patchTraceEvent(t, ev.id, (e) =>
                          e.kind === "assistant"
                            ? {
                                ...e,
                                text: p?.text ?? e.text,
                                reasoning: p?.reasoning ?? e.reasoning,
                                thoughtMs: p?.thoughtMs ?? e.thoughtMs,
                                streaming: false,
                                promptTokens: ev.promptTokens,
                                completionTokens: ev.completionTokens,
                              }
                            : e,
                        ),
                      );
                      if (ev.promptTokens || ev.completionTokens) {
                        set((s) => ({
                          runTokens: s.runTokens + (ev.promptTokens ?? 0) + (ev.completionTokens ?? 0),
                          runCostUsd: s.runCostUsd + paidUsd(ev.modelId, ev.promptTokens, ev.completionTokens),
                        }));
                      }
                      break;
                    }
                    case "usage":
                      set((s) => ({
                        runTokens: s.runTokens + (ev.promptTokens ?? 0) + (ev.completionTokens ?? 0),
                        runCostUsd: s.runCostUsd + paidUsd(ev.modelId, ev.promptTokens, ev.completionTokens),
                      }));
                      break;
                    case "context":
                      set({ contextChars: ev.chars });
                      break;
                    case "tool_writing": {
                      // The round's thinking is over once it starts asking for something.
                      for (const p of pending.values()) if (p.reasoning) p.thoughtMs ??= Date.now() - p.since;
                      if (get().waiting) set({ waiting: null });
                      const known = writing.has(ev.id);
                      writing.set(ev.id, { name: ev.name, args: ev.args });
                      if (known) scheduleFlush();
                      else pushTrace({ kind: "tool", id: ev.id, name: ev.name, args: ev.args, status: "writing", startedAt: Date.now() });
                      break;
                    }
                    case "tool_start": {
                      const row = { name: ev.name, args: ev.args, status: "running" as const, startedAt: Date.now() };
                      if (writing.delete(ev.id)) setTrace((t) => patchTraceEvent(t, ev.id, (e) => (e.kind === "tool" ? { ...e, ...row } : e)));
                      else pushTrace({ kind: "tool", id: ev.id, ...row });
                      break;
                    }
                    case "tool_progress":
                      setTrace((t) => patchTraceEvent(t, ev.id, (e) => (e.kind === "tool" ? { ...e, display: ev.note } : e)));
                      break;
                    case "tool_done":
                      setTrace((t) =>
                        patchTraceEvent(t, ev.id, (e) =>
                          e.kind === "tool"
                            ? {
                                ...e,
                                result: ev.result,
                                status: ev.isError ? "error" : "done",
                                endedAt: Date.now(),
                                display: ev.display,
                                change: ev.changes?.[0],
                                changes: ev.changes,
                              }
                            : e,
                        ),
                      );
                      if (ev.changes?.length) {
                        const recs = ev.changes;
                        set((s) => {
                          const changes = [...s.changes, ...recs];
                          return { changes, changedMap: recomputeChanged(changes) };
                        });
                        void get().refreshTree();
                        void syncTabs(recs.map((r) => r.path));
                      }
                      break;
                    case "todos":
                      set({ todos: ev.todos });
                      break;
                    case "status":
                      systemNote(ev.text, ev.tone);
                      break;
                    case "verdict":
                      pushTrace({ kind: "verdict", id: uid(), verdict: ev.verdict });
                      // Each round of checks replaces the last.
                      if (turnVerdicts.length && turnVerdicts.some((v) => v.command === ev.verdict.command)) turnVerdicts.length = 0;
                      turnVerdicts.push(ev.verdict);
                      set({ problems: problemsFromVerdicts(turnVerdicts, get().paths) });
                      break;
                    case "mode":
                      set({ mode: ev.mode });
                      break;
                    case "review":
                      pushTrace({ kind: "review", id: uid(), outcome: ev.outcome, text: ev.text, modelId: ev.modelId });
                      break;
                    case "done":
                      set({ report: ev.report, problems: problemsFromVerdicts(ev.report.verdicts, get().paths) });
                      pushTrace({ kind: "report", id: uid(), report: ev.report });
                      break;
                    case "error":
                      pushTrace({ kind: "system", id: uid(), text: ev.message, tone: ev.code === "aborted" ? "info" : "error" });
                      break;
                  }
                },
              },
            );

            const result = await Promise.race([turn, letGo]);
            set({ history: [...history, ...(withoutPictures(result.messages) as RouterMsg[])] });
          } catch (e) {
            if ((e as Error).name !== "AbortError") systemNote((e as Error).message, "error");
          } finally {
            const stopped = !!abortCtrl?.signal.aborted;
            if (flushTimer != null) {
              clearTimeout(flushTimer);
              flushPending();
            }
            clearInterval(autosave);
            browser?.close();
            // However the turn ended, nothing is still being written or run.
            pending.clear();
            writing.clear();
            setTrace((t) =>
              t.some((e) => (e.kind === "assistant" && e.streaming) || (e.kind === "tool" && (e.status === "running" || e.status === "writing")))
                ? t
                    // A call that was never finished being asked for never happened.
                    .filter((e) => !(e.kind === "tool" && e.status === "writing"))
                    .filter((e) => !(e.kind === "assistant" && e.streaming && !e.text.trim() && !e.reasoning.trim()))
                    .map((e) =>
                      e.kind === "assistant" && e.streaming
                        ? { ...e, streaming: false }
                        : e.kind === "tool" && e.status === "running"
                          ? { ...e, status: "error" as const, result: e.result ?? "Stopped before it finished.", display: "stopped", endedAt: Date.now() }
                          : e,
                    )
                : t,
            );
            set({ running: false, startedAt: null, waiting: null, pendingPlan: null, pendingQuestion: null });
            dropApprovals();
            planResolve = null;
            questionResolve = null;
            abortCtrl = null;
            await w.flush().catch(() => {});
            if (isLocal) {
              const nets = netChanges(get().changes.slice(changeMark).filter((c) => c.tool !== "editor"));
              const cp = capturePartialCheckpoint({
                id: uid(),
                projectId: pid,
                sessionId: turnSession ?? get().sessionId,
                turnId,
                label: shortLabel(typed),
                historyLength: turnHistory,
                changes: nets.map((n) => ({ path: n.path, before: n.before })),
              });
              if (cp) await saveCheckpoint(cp).catch(() => {});
            }
            await syncTabs();
            await persistSession();
            await refreshCheckpoints();
            over();
            // Said when it was too late for this turn, so it begins the next one.
            const late = stopped || projectId() !== pid ? [] : steeringBuf.splice(0);
            if (late.length) {
              const ids = new Set(late.map((l) => l.id));
              setTrace((t) => t.filter((e) => !ids.has(e.id)));
              void get().runTask(late.map((l) => l.text).filter(Boolean).join("\n\n"), keyHeaders, { about: late.flatMap((l) => l.about) });
            }
          }
        },

        async halt() {
          if (get().running) get().stop();
          await Promise.race([turnOver, new Promise((r) => setTimeout(r, HALT_MS))]);
        },

        stop() {
          dropApprovals();
          planResolve?.({ approved: false });
          planResolve = null;
          questionResolve?.("");
          questionResolve = null;
          set({ pendingPlan: null, pendingQuestion: null });
          abortCtrl?.abort();
          shells?.interrupt();
          ws?.killActive();
          set({ waiting: null });
        },

        clearConversation() {
          seen = new SeenFiles();
          memoryShown = new Set();
          set(EMPTY_TASK);
        },

        shellOutput: (id) => shells?.tail(id, 20_000) ?? "",

        killShell(id) {
          shells?.kill(id);
        },

        reviewFiles() {
          return netChanges(get().changes);
        },

        async readCurrent(path) {
          if (!ws || !isTextPath(path)) return null;
          return ws.readFile(path).catch(() => null);
        },

        async putBack(files) {
          if (!ws || get().running) return;
          for (const { path, to } of files) {
            const before = await ws.readFile(path).catch(() => null);
            if (before === to) continue;
            if (to === null) await ws.deleteFile(path).catch(() => {});
            else await ws.writeFile(path, to);
            recordChange({ id: uid(), path, before, after: to, tool: "restore", ts: Date.now() });
          }
          await get().refreshTree();
          await syncTabs(files.map((f) => f.path));
        },

        acceptChanges(paths) {
          set((s) => {
            const now = Date.now();
            const done = new Set(paths ?? s.changes.map((c) => c.path));
            const changes = s.changes.filter((c) => !done.has(c.path));
            return {
              changes,
              changedMap: recomputeChanged(changes),
              kept: { ...s.kept, ...Object.fromEntries([...done].map((p) => [p, now])) },
            };
          });
          saveSoon();
        },

        workspace: () => ws,

        git() {
          const git = (ws as (Workspace & { git?: Git }) | null)?.git;
          return git && get().project?.local ? git : null;
        },

        async originChanges() {
          const origin = get().project?.github;
          if (!origin || !ws) return [];
          return diffAgainstOrigin(origin, await readTextFiles(ws));
        },

        async markPublished(branch, commitSha) {
          const project = get().project;
          if (!project?.github || !ws) return;
          const github = {
            ...project.github,
            sha: commitSha,
            headBranch: branch,
            fingerprints: fingerprintAll(await readTextFiles(ws)),
          };
          await updateProject(project.id, { github });
          set({ project: { ...project, github } });
          appendTerminal(`[published ${github.owner}/${github.repo}@${branch} at ${commitSha.slice(0, 7)}]\n`);
        },

        async rewind(checkpointId, what) {
          const pid = projectId();
          if (!ws || !pid || get().running) return;
          const cp = await getCheckpoint(checkpointId);
          if (!cp) return complain("That point is no longer stored.");
          if (what !== "conversation") {
            await ws.flush();
            const plan = cp.partial
              ? planPartialRestore(await listCheckpoints(pid), cp)
              : planRestore(await readProjectFiles(pid), cp);
            // Putting a file back is a change of its own, so what is left to review stays right.
            const now = (p: string) => (isTextPath(p) ? ws!.readFile(p).catch(() => null) : Promise.resolve(null));
            for (const p of plan.remove) {
              const before = await now(p);
              await ws.deleteFile(p).catch(() => {});
              recordChange({ id: uid(), path: p, before, after: null, tool: "restore", ts: Date.now() });
            }
            for (const [p, c] of Object.entries(plan.write)) {
              const before = await now(p);
              await ws.writeFile(p, c);
              recordChange({ id: uid(), path: p, before, after: typeof c === "string" ? c : null, tool: "restore", ts: Date.now() });
            }
            await ws.flush();
            set({ problems: [] });
            await get().refreshTree();
            await syncTabs();
          }
          if (what !== "code") {
            const cut = cp.turnId ? rewindConversation(get().trace, get().history, cp.turnId, cp.historyLength) : null;
            if (!cut || (cp.sessionId && cp.sessionId !== get().sessionId)) {
              complain("That point belongs to another task, so only its files can be put back.");
            } else {
              const userEv = get().trace.find((e) => e.id === cp.turnId);
              // With the files back too, everything since is undone. With the
              // conversation alone, the files keep changes nothing speaks of now.
              const own = ownChanges(get().changes, cut.trace).filter((c) => what === "conversation" || c.ts < cp.ts);
              loadSessionState({ trace: cut.trace, history: cut.history, todos: [], own, kept: get().kept });
              // Later checkpoints of this conversation now point at turns that are gone.
              const later = (await listCheckpoints(pid)).filter((c) => c.ts > cp.ts && c.sessionId === cp.sessionId);
              await deleteCheckpoints([...later.map((c) => c.id), cp.id]);
              await refreshCheckpoints();
              // Rewound to before its first turn, the conversation is empty:
              // delete it rather than leave the stored copy with the old turns.
              const sid = get().sessionId;
              if (cut.trace.length === 0 && sid) await get().deleteSession(sid);
              else await persistSession();
              // Last, once the message box belongs to the conversation as it is now.
              set({ composerDraft: userEv && userEv.kind === "user" ? userEv.text : null });
            }
          }
          toast(what === "code" ? "The files are back as they were" : what === "conversation" ? "The conversation is back as it was" : "Files and conversation are back as they were");
        },
      };
    },
    {
      name: "atlas-code",
      // v3: permission modes replace agent/plan, the per-tool policy became
      // overrides only (the old map set every tool to "allow", which would
      // now silence every mode), and run_command is now bash.
      // v4: the empty-catch guard is off unless someone chose it.
      version: 4,
      migrate: (state, version) => {
        const s = (state ?? {}) as Record<string, unknown>;
        if (version < 2) s.modelId = "";
        if (version < 3) {
          s.mode = s.mode === "plan" ? "plan" : "acceptEdits";
          s.toolPolicy = {};
          s.hooks = Array.isArray(s.hooks) ? migrateHooks(s.hooks as Hook[]) : DEFAULT_HOOKS;
          delete s.sessionId;
        }
        if (version < 4 && Array.isArray(s.hooks)) s.hooks = relaxEmptyCatch(s.hooks as Hook[]);
        return s as never;
      },
      partialize: (s) => ({
        modelId: s.modelId,
        reviewerModelId: s.reviewerModelId,
        mode: s.mode,
        verify: s.verify,
        review: s.review,
        toolPolicy: s.toolPolicy,
        hooks: s.hooks,
        lastSession: s.lastSession,
        costCeilingUsd: s.costCeilingUsd,
      }),
    },
  ),
);
