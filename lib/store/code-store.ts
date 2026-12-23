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
 * The terminal is not state here: it is a stream (`lib/code/terminal-bus.ts`)
 * that an xterm renders, fed by the interactive shell and by everything the
 * agent and the checks run.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getWorkspace, isTextPath, type ShellSession, type Workspace } from "@/lib/code/workspace";
import { directWorkspace, persistWorkspace, type PersistedWorkspace } from "@/lib/code/project/persist";
import { connectLocalWorkspace, type RunnerCreds, type RunnerInfo } from "@/lib/code/env/local-runner";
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
import { runPython } from "@/lib/code/pyodide";
import { ShellManager, type ShellInfo } from "@/lib/code/tools/shells";
import { SeenFiles, type ChangeRecord } from "@/lib/code/tools";
import { runCodeTurn, type PlanDecision, type Todo, type TurnReport } from "@/lib/code/engine/turn";
import { buildRepoMap, buildSystemPrompt, expandMentions } from "@/lib/code/engine/context";
import { loadExternalTools } from "@/lib/code/engine/external";
import { netChanges, type NetChange } from "@/lib/code/engine/review";
import {
  DEFAULT_HOOKS,
  commandRules,
  migrateHooks,
  relaxEmptyCatch,
  type Hook,
  type PermissionMode,
  type PolicyDecision,
  type ToolPolicy,
} from "@/lib/code/engine/permissions";
import { problemsFromVerdicts, type Problem } from "@/lib/code/problems";
import { terminalBus } from "@/lib/code/terminal-bus";
import { codeSessions, takeLegacySessions, type CodeSessionMeta } from "@/lib/code/sessions";
import { getModelById } from "@/lib/catalog";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import type { ChatMessage as RouterMsg } from "@/lib/router";
import { compactConversation } from "@/lib/agent-core/compact";
import type { LoopMessage, WireEvent } from "@/lib/agent-core/loop";
import type { LegacyUiEvent, TraceEvent, Verdict } from "@/lib/engine/types";
import { applyHunkDecisions, splitHunks } from "@/lib/engine/changeset";
import { appendTrace, patchTraceEvent, projectUiEvents, type TraceInput } from "@/lib/engine/trace";
import { buildHandoffBrief, compactHistory, estimateTokens } from "@/lib/engine/context";
import { mergeRoles, type AgentRole } from "@/lib/engine/orchestrator";
import { expandTemplate, matchTemplateInput } from "@/lib/engine/templates";
import { messageCostUsd } from "@/lib/chat/cost";
import { diffAgainstOrigin, fingerprintAll, type FileChange } from "@/lib/github/push";
import { postSSE } from "@/lib/sse-client";
import { outputBudget } from "@/lib/chat/continuation";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { featureAllowed } from "@/lib/store/entitlements-store";
import { formatArgsForReview } from "@/lib/mcp/approval";

export type WsStatus = "idle" | "booting" | "ready" | "fallback" | "missing" | "disconnected" | "error";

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

export interface DevServer {
  port: number;
  url: string;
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
/** Quiet time after shell output before the files are compared with storage. */
const SHELL_SETTLE_MS = 1_200;

interface CodeState {
  status: WsStatus;
  bootNote: string;
  wsKind: "webcontainer" | "memory" | "local" | null;
  project: ProjectMeta | null;
  /** The runner, when the project is a folder on this computer. */
  local: RunnerInfo | null;
  /** Pair this tab with the project's runner, then open it. */
  connectRunner: (creds: RunnerCreds) => Promise<void>;

  trace: TraceEvent[];
  /** Projection of `trace` for the row components (kept in lockstep). */
  events: UiEvent[];
  running: boolean;
  history: RouterMsg[];
  /** The agent's checklist for the current conversation. */
  todos: Todo[];
  /** The last turn's report. */
  report: TurnReport | null;
  /** How much the model is being sent, in characters, as of the last round. */
  contextChars: number;
  /** Waiting before asking the model again, and why. */
  waiting: { text: string; until: number } | null;

  paths: string[];
  /** Folders made in the tree that have no files yet. */
  extraDirs: string[];
  changedMap: Record<string, "new" | "modified">;
  tabs: EditorTab[];
  activePath: string | null;
  /** A line the editor should scroll to (problems, search). */
  reveal: { path: string; line: number; nonce: number } | null;

  shells: ShellInfo[];
  shellState: "off" | "starting" | "on" | "unavailable";
  servers: DevServer[];
  previewPort: number | null;
  problems: Problem[];
  changes: ChangeRecord[];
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

  /** A call waiting for the user's yes or no. */
  pendingApproval: { name: string; args: string } | null;
  resolveApproval: (allow: boolean, always?: boolean) => void;
  /** A plan waiting for approval (plan mode). */
  pendingPlan: { plan: string } | null;
  resolvePlan: (decision: PlanDecision) => void;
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

  queueSteering: (text: string) => void;

  sessionId: string | null;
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

  boot: (projectId: string) => Promise<void>;
  refreshTree: () => Promise<void>;

  /** Open (or switch to) a file's tab, optionally at a line. */
  openFile: (path: string, line?: number) => Promise<void>;
  /** Kept for callers that only select. */
  selectFile: (path: string) => Promise<void>;
  closeTab: (path: string) => void;
  setTabValue: (path: string, value: string) => void;
  saveTab: (path?: string) => Promise<void>;
  saveAll: () => Promise<void>;
  /** Push pending writes to storage (before export or leaving). */
  flushFiles: () => Promise<void>;

  createFile: (path: string, content?: string) => Promise<string | null>;
  createFolder: (path: string) => void;
  renamePath: (from: string, to: string) => Promise<string | null>;
  deletePath: (path: string) => Promise<void>;

  startShell: (cols: number, rows: number) => Promise<void>;
  shellInput: (data: string) => void;
  shellResize: (cols: number, rows: number) => void;
  restartShell: () => Promise<void>;
  clearTerminal: () => void;

  runTask: (goal: string, keyHeaders: Record<string, string>) => Promise<void>;
  stop: () => void;
  clearConversation: () => void;

  killShell: (id: string) => void;

  handoff: () => string;
  ingestEscalation: (
    payload: import("@/lib/chat/escalate").EscalationPayload,
    keyHeaders: Record<string, string>,
  ) => Promise<void>;

  /** The session's net change per file, against what each file was before it was first changed. */
  reviewFiles: () => NetChange[];
  /** A file as it is now in the workspace, or null if it is gone. */
  readCurrent: (path: string) => Promise<string | null>;
  /** Put back some of a file's hunks, judged against the file as it is now. */
  revertHunks: (path: string, hunkIndexes: number[]) => Promise<void>;
  revertFile: (path: string) => Promise<void>;
  /** Accept the changes: they stop being listed for review. */
  acceptChanges: (paths?: string[]) => void;
  revertChange: (id: string) => Promise<void>;
  /** Text files that differ from the GitHub commit the project was imported from. */
  originChanges: () => Promise<FileChange[]>;
  /** Record a publish: the project is now at that commit on that branch. */
  markPublished: (branch: string, commitSha: string) => Promise<void>;
  /** Put back the code, the conversation, or both, as they were before a turn. */
  rewind: (checkpointId: string, what: "code" | "conversation" | "both") => Promise<void>;
  restoreCheckpoint: (id: string) => Promise<void>;
}

// ── Module plumbing (not reactive) ──────────────────────────────────────────

let raw: Workspace | null = null;
/** The project last asked to boot, so a runner pairing can resume it. */
let lastBootId: string | null = null;
let ws: PersistedWorkspace | null = null;
let shells: ShellManager | null = null;
let shell: ShellSession | null = null;
let shellTyped = false;
let shellSettle: ReturnType<typeof setTimeout> | null = null;
let runtimeListeners = false;
let abortCtrl: AbortController | null = null;
let approvalResolve: ((ok: boolean) => void) | null = null;
let planResolve: ((d: PlanDecision) => void) | null = null;
let questionResolve: ((a: string) => void) | null = null;
let steeringBuf: string[] = [];
/** What the agent has read, and which notes it has seen: per conversation. */
let seen = new SeenFiles();
let nodeV: Promise<string | undefined> | undefined;
let memoryShown = new Set<string>();

const pending = new Map<string, { text: string; reasoning: string }>();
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
const INIT_GOAL = `Explore this project and write ATLAS.md at its root: the project's memory for future sessions. Include how to install, run, test and build it (the exact commands), the layout of the code, and conventions a newcomer would trip over. Keep it under 60 lines. If ATLAS.md already exists, improve it rather than starting over.`;

export const CODE_COMMANDS: { command: string; description: string }[] = [
  { command: "/init", description: "Explore the project and write ATLAS.md" },
  { command: "/compact", description: "Shrink the conversation to free up context" },
  { command: "/clear", description: "Start a new conversation" },
];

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
        if (pending.size === 0) return;
        setTrace((t) =>
          t.map((e) => {
            if (e.kind !== "assistant") return e;
            const p = pending.get(e.id);
            return p ? { ...e, text: p.text, reasoning: p.reasoning } : e;
          }),
        );
      };
      const scheduleFlush = () => {
        if (flushTimer == null) flushTimer = setTimeout(flushPending, 48);
      };

      /** What tools, checks and Atlas itself print, shown in the terminal. */
      const appendTerminal = (text: string) => terminalBus.writeAgent(text);

      const systemNote = (text: string, tone: "info" | "error" = "info") =>
        pushTrace({ kind: "system", id: uid(), text, tone });

      const projectId = () => get().project?.id ?? null;

      const persistSession = async () => {
        const pid = projectId();
        const { trace, events, history, modelId, mode, sessions, todos } = get();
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
        };
        try {
          await codeSessions.save(meta, { trace, history, todos });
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

      const recordChange = (change: ChangeRecord) =>
        set((s) => {
          const changes = [...s.changes, change];
          return { changes, changedMap: recomputeChanged(changes) };
        });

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
            { modelId, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.2, maxTokens: 4_000 },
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
        if (raw?.kind !== "webcontainer") return undefined;
        nodeV ??= raw.exec("node -v", undefined, 15_000).then(
          (r) => /v\d+[\d.]*/.exec(r.output)?.[0],
          () => undefined,
        );
        return nodeV;
      };

      const loadSessionState = (state: { trace: TraceEvent[]; history: RouterMsg[]; todos?: Todo[] }) => {
        seen = new SeenFiles();
        memoryShown = new Set();
        set({
          trace: state.trace,
          events: projectUiEvents(state.trace),
          history: state.history,
          todos: state.todos ?? [],
          report: null,
          contextChars: 0,
        });
      };

      /** The shell printed something: once it goes quiet, save what it changed. */
      const onShellData = (data: string) => {
        terminalBus.write(data);
        if (!shellTyped) return;
        if (shellSettle) clearTimeout(shellSettle);
        shellSettle = setTimeout(() => {
          shellSettle = null;
          shellTyped = false;
          void ws?.reconcile();
        }, SHELL_SETTLE_MS);
      };

      return {
        status: "idle",
        bootNote: "",
        wsKind: null,
        project: null,
        local: null,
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
        shellState: "off",
        servers: [],
        previewPort: null,
        problems: [],
        changes: [],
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
        resolveApproval(allow, always) {
          const pa = get().pendingApproval;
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
          set({ pendingApproval: null });
          approvalResolve?.(allow);
          approvalResolve = null;
        },

        pendingPlan: null,
        resolvePlan(decision) {
          if (!get().pendingPlan) return;
          set({ pendingPlan: null });
          setTrace((t) =>
            t.map((e) =>
              e.kind === "plan" && e.status === "pending"
                ? { ...e, status: decision.approved ? "approved" : "rejected", feedback: decision.feedback }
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

        queueSteering(text) {
          const clean = text.trim();
          if (!clean || !get().running) return;
          steeringBuf.push(clean);
          pushTrace({ kind: "steering", id: uid(), text: clean });
        },

        sessionId: null,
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
            pendingApproval: null,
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
          set((s) => ({
            sessions: s.sessions.filter((m) => m.id !== id),
            ...(s.sessionId === id ? { sessionId: null } : {}),
          }));
          await codeSessions.remove(id).catch(() => {});
        },

        previewUrl: null,
        setPreviewPort(port) {
          const server = get().servers.find((s) => s.port === port);
          if (server) set({ previewPort: port, previewUrl: server.url });
        },
        dismissPreview: () => set({ previewUrl: null, previewPort: null }),

        async boot(pid) {
          const st = get();
          if (st.project?.id === pid && (st.status === "booting" || st.status === "ready" || st.status === "fallback")) return;
          set({ status: "booting", bootNote: "", project: null });
          try {
            const meta = await getProject(pid);
            if (!meta) {
              set({ status: "missing", bootNote: "This project does not exist in this browser." });
              return;
            }
            lastBootId = pid;
            shell?.kill();
            shell = null;
            let files: Record<string, import("@/lib/code/project/files").FileContent> = {};
            let note: string;
            let local: RunnerInfo | null = null;
            if (meta.local) {
              // A folder on this computer: its runner, paired in this tab.
              const creds = loadRunnerCreds(pid);
              if (!creds) {
                set({ project: meta, status: "disconnected", bootNote: "Not connected to the runner in this tab.", local: null });
                return;
              }
              try {
                const lw = await connectLocalWorkspace(creds);
                if (lw.info.root !== meta.local.root) {
                  set({
                    project: meta,
                    status: "disconnected",
                    bootNote: `That runner serves ${lw.info.root}, not ${meta.local.root}.`,
                  });
                  return;
                }
                raw = lw;
                local = lw.info;
              } catch (e) {
                set({ project: meta, status: "disconnected", bootNote: (e as Error).message, local: null });
                return;
              }
              ws = directWorkspace(raw);
              note = `${local.root}${local.readOnly ? " · read-only" : local.noExec ? " · no commands" : ""}`;
            } else {
              files = await readProjectFiles(pid);
              const boot = await getWorkspace();
              raw = boot.workspace;
              await raw.reset(files);
              ws = persistWorkspace(raw, files, (c) => applyFileChanges(pid, c), {
                onError: (e) => systemNote(`Could not save a file to browser storage: ${(e as Error).message}`, "error"),
              });
              note = boot.note;
            }
            // Commands, Python and the agent all change files; whatever reaches
            // storage refreshes the tree and the open tabs.
            ws.onPersisted((changed) => {
              void get().refreshTree();
              if (!get().running) void syncTabs(changed ?? undefined);
            });
            shells?.killAll();
            shells = new ShellManager(() => ws!, appendTerminal);
            shells.subscribe((list) => set({ shells: list }));
            if (!runtimeListeners && raw.kind !== "local") {
              runtimeListeners = true;
              raw.onServerReady((port, url) => {
                set((s) => ({
                  servers: [...s.servers.filter((x) => x.port !== port), { port, url }].sort((a, b) => a.port - b.port),
                  previewPort: port,
                  previewUrl: url,
                }));
                appendTerminal(`[server ready on port ${port}]\n`);
              });
              raw.onPort((port, type, url) => {
                if (type === "open") shells?.portOpened(port);
                else shells?.portClosed(port);
                if (type === "open") {
                  set((s) => ({ servers: [...s.servers.filter((x) => x.port !== port), { port, url }].sort((a, b) => a.port - b.port) }));
                } else {
                  set((s) => {
                    const servers = s.servers.filter((x) => x.port !== port);
                    const gone = s.previewPort === port;
                    return {
                      servers,
                      ...(gone ? { previewPort: servers[0]?.port ?? null, previewUrl: servers[0]?.url ?? null } : {}),
                    };
                  });
                }
              });
            }
            void updateProject(pid, { openedAt: Date.now() });
            terminalBus.clear();
            set({
              project: meta,
              local,
              status: raw.kind === "memory" ? "fallback" : "ready",
              bootNote: note,
              wsKind: raw.kind,
              changes: [],
              changedMap: {},
              shells: [],
              shellState: raw.kind === "memory" ? "unavailable" : "off",
              tabs: [],
              activePath: null,
              extraDirs: [],
              problems: [],
              servers: [],
              previewPort: null,
              previewUrl: null,
            });
            await get().refreshTree();
            const first = get().paths.includes("README.md") ? "README.md" : get().paths.includes("ATLAS.md") ? "ATLAS.md" : get().paths[0];
            if (first) await get().openFile(first);

            await afterHydration();
            // Sessions saved by the old localStorage driver join the first project opened.
            for (const legacy of takeLegacySessions(pid)) await codeSessions.save(legacy.meta, legacy.state).catch(() => {});
            const list = await codeSessions.list(pid).catch(() => []);
            set({ sessions: list, sessionId: null, trace: [], events: [], history: [], todos: [], report: null });
            const last = get().lastSession[pid];
            if (last && list.some((s) => s.id === last)) await get().openSession(last);
            await refreshCheckpoints();

            // Dependencies are not saved with the project; put them back.
            if (raw.kind === "webcontainer" && files["package.json"] !== undefined) {
              const pkg = typeof files["package.json"] === "string" ? files["package.json"] : null;
              if (needsInstall(pkg, false)) {
                appendTerminal("Installing dependencies (they are not saved with the project)…\n");
                await shells.start("npm install");
              }
            }
          } catch (e) {
            set({ status: "error", bootNote: (e as Error).message });
          }
        },

        async refreshTree() {
          if (!ws) return;
          const files = await ws.listFiles();
          const paths = files.map((f) => f.path);
          // A folder made in the tree stops being "extra" once it has a file.
          set((s) => ({ paths, extraDirs: s.extraDirs.filter((d) => !paths.some((p) => under(p, d))) }));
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
                systemNote(`Could not open ${path}: ${(e as Error).message}`, "error");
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

        async selectFile(path) {
          await get().openFile(path);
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
            systemNote((e as Error).message, "error");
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
            systemNote((e as Error).message, "error");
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
            systemNote(`${to} already exists.`, "error");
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

        async startShell(cols, rows) {
          if (!raw || shell || get().shellState === "starting") return;
          if (raw.kind === "memory") {
            set({ shellState: "unavailable" });
            return;
          }
          set({ shellState: "starting" });
          try {
            const session = await raw.openShell(onShellData, { cols, rows });
            if (!session) {
              set({ shellState: "unavailable" });
              return;
            }
            shell = session;
            set({ shellState: "on" });
            void session.exit.then(() => {
              if (shell === session) {
                shell = null;
                set({ shellState: "off" });
                terminalBus.write("\r\n\x1b[2m[shell exited; press Enter to start a new one]\x1b[0m\r\n");
              }
            });
          } catch (e) {
            set({ shellState: "off" });
            terminalBus.write(`\r\n[could not start a shell: ${(e as Error).message}]\r\n`);
          }
        },

        shellInput(data) {
          if (!shell) return;
          if (/[\r\n]/.test(data)) shellTyped = true;
          shell.write(data);
        },

        shellResize(cols, rows) {
          shell?.resize(cols, rows);
        },

        async restartShell() {
          shell?.kill();
          shell = null;
          set({ shellState: "off" });
        },

        clearTerminal() {
          terminalBus.clear();
        },

        async runTask(rawGoal, keyHeaders) {
          const pid = projectId();
          const w = ws;
          if (!w || !pid || !shells || get().running || !rawGoal.trim()) return;
          const modelId = get().modelId;
          if (!modelId) return;

          const typed = rawGoal.trim();
          if (typed === "/clear") return get().clearConversation();
          if (typed === "/compact") {
            const before = get().history;
            abortCtrl = new AbortController();
            set({ running: true, waiting: { text: "Summarising the conversation", until: 0 } });
            try {
              const after = await compact(before, modelId, keyHeaders, abortCtrl.signal, "compacted on request");
              if (after === before) systemNote("Nothing to compact yet.");
              else await persistSession();
            } catch (e) {
              if ((e as Error).name !== "AbortError") systemNote(`Could not compact: ${(e as Error).message}`, "error");
            } finally {
              abortCtrl = null;
              set({ running: false, waiting: null });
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
          set({ running: true, runCostUsd: 0, runTokens: 0, report: null, problems: [] });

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

          pushTrace({ kind: "user", id: turnId, text: rawGoal });
          abortCtrl = new AbortController();
          const signal = abortCtrl.signal;

          try {
            const listed = await w.listFiles();
            const paths = listed.map((f) => f.path);

            // Between-turn compaction near the context window.
            let history = get().history;
            const ctxWindow = getModelById(modelId)?.contextWindow ?? 128_000;
            if (estimateTokens(history) > ctxWindow * 0.6) {
              set({ waiting: { text: "Summarising the conversation to make room", until: 0 } });
              history = await compact(history, modelId, keyHeaders, signal, "compacted near the context limit");
              set({ waiting: null });
            }
            const { content: message, attached } = await expandMentions(goal, paths, (p) => w.readFile(p).catch(() => null));
            for (const p of attached) seen.add(p, await w.readFile(p).catch(() => undefined));
            const env = await getRouteEnv().catch(() => null);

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

            const askApproval = (name: string, args: string) =>
              new Promise<boolean>((resolve) => {
                approvalResolve = resolve;
                set({ pendingApproval: { name, args } });
              });

            const external = await loadExternalTools({
              web: true,
              searchKey: useKeysStore.getState().searchKey,
              searchProvider: useSettingsStore.getState().searchProvider,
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
              extra: external?.promptBlocks,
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
                stream: (mid, messages, tools) =>
                  postSSE<WireEvent>(
                    "/api/v1/router/chat",
                    {
                      modelId: mid,
                      messages,
                      temperature: 0.2,
                      maxTokens: outputBudget(getModelById(mid)?.maxOutput, CODE_OUTPUT_TOKENS),
                      ...(tools?.length ? { tools, toolChoice: "auto" } : {}),
                    },
                    signal,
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
                costOf: (mid, p, c) => messageCostUsd(mid, p, c),
                uid,
              },
              {
                message,
                history: history as LoopMessage[],
                system,
                projectName: get().project?.name ?? "project",
                modelId,
                getMode: () => get().mode,
                setMode: (m) => set({ mode: m }),
                policy: get().toolPolicy,
                hooks: get().hooks,
                roles,
                verify: get().verify,
                review: get().review,
                reviewerModelId: get().reviewerModelId || undefined,
                costCeilingUsd: get().costCeilingUsd,
                drainSteering: () =>
                  steeringBuf.splice(0).map((text) => ({
                    role: "user" as const,
                    content: `[The user added, while you were working]: ${text}`,
                  })),
                signal,
                onEvent: (ev) => {
                  switch (ev.type) {
                    case "assistant_start":
                      if (get().waiting) set({ waiting: null });
                      pending.set(ev.id, { text: "", reasoning: "" });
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
                      systemNote(`${getModelById(ev.from)?.name ?? ev.from} could not carry on: ${ev.reason}. ${getModelById(ev.to)?.name ?? ev.to} has taken over this turn.`);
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
                      if (p) p.text += ev.delta;
                      scheduleFlush();
                      break;
                    }
                    case "reasoning": {
                      const p = pending.get(ev.id);
                      if (p) p.reasoning += ev.delta;
                      scheduleFlush();
                      break;
                    }
                    case "assistant_done": {
                      const p = pending.get(ev.id);
                      pending.delete(ev.id);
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
                          runCostUsd: s.runCostUsd + messageCostUsd(modelId, ev.promptTokens, ev.completionTokens),
                        }));
                      }
                      break;
                    }
                    case "usage":
                      set((s) => ({
                        runTokens: s.runTokens + (ev.promptTokens ?? 0) + (ev.completionTokens ?? 0),
                        runCostUsd: s.runCostUsd + messageCostUsd(ev.modelId, ev.promptTokens, ev.completionTokens),
                      }));
                      break;
                    case "context":
                      set({ contextChars: ev.chars });
                      break;
                    case "tool_start":
                      pushTrace({ kind: "tool", id: ev.id, name: ev.name, args: ev.args, status: "running", startedAt: Date.now() });
                      break;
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
                        const last = recs[recs.length - 1];
                        if (last.after !== null) void get().openFile(last.path);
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
            set({ history: [...history, ...(result.messages as RouterMsg[])] });
          } catch (e) {
            if ((e as Error).name !== "AbortError") systemNote((e as Error).message, "error");
          } finally {
            if (flushTimer != null) {
              clearTimeout(flushTimer);
              flushPending();
            }
            // However the turn ended, nothing is still being written or run.
            pending.clear();
            setTrace((t) =>
              t.some((e) => (e.kind === "assistant" && e.streaming) || (e.kind === "tool" && e.status === "running"))
                ? t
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
            set({ running: false, waiting: null, pendingApproval: null, pendingPlan: null, pendingQuestion: null });
            approvalResolve = null;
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
          }
        },

        stop() {
          approvalResolve?.(false);
          approvalResolve = null;
          planResolve?.({ approved: false });
          planResolve = null;
          questionResolve?.("");
          questionResolve = null;
          set({ pendingApproval: null, pendingPlan: null, pendingQuestion: null });
          abortCtrl?.abort();
          shells?.interrupt();
          ws?.killActive();
          set({ waiting: null });
        },

        clearConversation() {
          seen = new SeenFiles();
          memoryShown = new Set();
          set({ trace: [], events: [], history: [], todos: [], report: null, sessionId: null, contextChars: 0 });
        },

        killShell(id) {
          shells?.kill(id);
        },

        handoff() {
          const { changes, runCostUsd, todos } = get();
          const brief =
            buildHandoffBrief(null, {
              changedFiles: [...new Set(changes.map((c) => c.path))],
              costUsd: runCostUsd || undefined,
            }) + (todos.length ? `\n## Checklist\n${todos.map((t) => `- [${t.status === "completed" ? "x" : " "}] ${t.content}`).join("\n")}\n` : "");
          get().clearConversation();
          set({
            history: [
              { role: "user", content: `Resume from this handoff brief (produced by the previous session):\n\n${brief}` },
              { role: "assistant", content: "Understood. I have the handoff brief and will continue from that state." },
            ] as RouterMsg[],
          });
          systemNote("Session handed off: a resume brief seeds this fresh session.");
          return brief;
        },

        async ingestEscalation(payload, keyHeaders) {
          if (!ws) return;
          for (const art of payload.artifacts) await ws.writeFile(art.filename, art.content).catch(() => {});
          for (const att of payload.attachments) if (att.text) await ws.writeFile(att.name, att.text).catch(() => {});
          await get().refreshTree();
          const goal = [payload.brief, payload.conversationSummary ? `\n\nConversation context:\n${payload.conversationSummary}` : ""].join("");
          systemNote(`Brought over from Chat: ${payload.artifacts.length} artifact(s).`);
          await get().runTask(goal, keyHeaders);
        },

        reviewFiles() {
          return netChanges(get().changes);
        },

        async readCurrent(path) {
          if (!ws || !isTextPath(path)) return null;
          return ws.readFile(path).catch(() => null);
        },

        async revertHunks(path, hunkIndexes) {
          if (!ws) return;
          const net = netChanges(get().changes).find((n) => n.path === path);
          if (!net) return;
          const current = await ws.readFile(path).catch(() => null);
          const before = net.before ?? "";
          const hunks = splitHunks(path, before, current ?? "");
          for (const i of hunkIndexes) if (hunks[i]) hunks[i].accepted = false;
          const next = applyHunkDecisions(before, hunks);
          if (net.before === null && hunks.every((h) => !h.accepted)) {
            await ws.deleteFile(path).catch(() => {});
            recordChange({ id: uid(), path, before: current, after: null, tool: "restore", ts: Date.now() });
          } else {
            await ws.writeFile(path, next);
            recordChange({ id: uid(), path, before: current, after: next, tool: "restore", ts: Date.now() });
          }
          await get().refreshTree();
          await syncTabs([path]);
        },

        async revertFile(path) {
          if (!ws) return;
          const net = netChanges(get().changes).find((n) => n.path === path);
          if (!net) return;
          const current = await ws.readFile(path).catch(() => null);
          if (net.before === null) await ws.deleteFile(path).catch(() => {});
          else await ws.writeFile(path, net.before);
          recordChange({ id: uid(), path, before: current, after: net.before, tool: "restore", ts: Date.now() });
          await get().refreshTree();
          await syncTabs([path]);
        },

        acceptChanges(paths) {
          set((s) => {
            const changes = paths ? s.changes.filter((c) => !paths.includes(c.path)) : [];
            return { changes, changedMap: recomputeChanged(changes) };
          });
        },

        async revertChange(id) {
          if (!ws) return;
          const change = get().changes.find((c) => c.id === id);
          if (!change) return;
          if (change.before === null) await ws.deleteFile(change.path).catch(() => {});
          else await ws.writeFile(change.path, change.before);
          set((s) => {
            const changes = s.changes.filter((c) => c.id !== id);
            return { changes, changedMap: recomputeChanged(changes) };
          });
          await get().refreshTree();
          await syncTabs([change.path]);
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
          if (!cp) {
            systemNote("That checkpoint is no longer stored.", "error");
            return;
          }
          if (what !== "conversation") {
            await ws.flush();
            const plan = cp.partial
              ? planPartialRestore(await listCheckpoints(pid), cp)
              : planRestore(await readProjectFiles(pid), cp);
            for (const p of plan.remove) await ws.deleteFile(p).catch(() => {});
            for (const [p, c] of Object.entries(plan.write)) await ws.writeFile(p, c);
            await ws.flush();
            set({ changes: [], changedMap: {}, problems: [] });
            await get().refreshTree();
            await syncTabs();
          }
          if (what !== "code") {
            const cut = cp.turnId ? rewindConversation(get().trace, get().history, cp.turnId, cp.historyLength) : null;
            if (!cut || (cp.sessionId && cp.sessionId !== get().sessionId)) {
              systemNote("That checkpoint belongs to another conversation, so only its files can be restored.", "error");
            } else {
              const userEv = get().trace.find((e) => e.id === cp.turnId);
              set({ composerDraft: userEv && userEv.kind === "user" ? userEv.text : null });
              loadSessionState({ trace: cut.trace, history: cut.history, todos: [] });
              // Later checkpoints of this conversation now point at turns that are gone.
              const later = (await listCheckpoints(pid)).filter((c) => c.ts > cp.ts && c.sessionId === cp.sessionId);
              await deleteCheckpoints([...later.map((c) => c.id), cp.id]);
              await refreshCheckpoints();
              // Rewound to before its first turn, the conversation is empty:
              // delete it rather than leave the stored copy with the old turns.
              const sid = get().sessionId;
              if (cut.trace.length === 0 && sid) await get().deleteSession(sid);
              else await persistSession();
            }
          }
          const label = what === "both" ? "code and conversation" : what;
          systemNote(`Rewound the ${label} to before "${cp.label}".`);
        },

        async restoreCheckpoint(id) {
          await get().rewind(id, "code");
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
