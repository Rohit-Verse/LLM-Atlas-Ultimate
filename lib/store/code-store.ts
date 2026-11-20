"use client";

/**
 * The Atlas Code workspace store: one open project, its files, its terminal,
 * and the agent conversation about it.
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
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getWorkspace, isTextPath, type Workspace } from "@/lib/code/workspace";
import { persistWorkspace, type PersistedWorkspace } from "@/lib/code/project/persist";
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
import { captureCheckpoint, planRestore, rewindConversation } from "@/lib/code/project/checkpoint";
import { needsInstall } from "@/lib/code/project/templates";
import { runPython } from "@/lib/code/pyodide";
import { ShellManager, type ShellInfo } from "@/lib/code/tools/shells";
import type { ChangeRecord } from "@/lib/code/tools";
import { runCodeTurn, type PlanDecision, type Todo, type TurnReport } from "@/lib/code/engine/turn";
import { buildRepoMap, buildSystemPrompt, expandMentions } from "@/lib/code/engine/context";
import { loadExternalTools } from "@/lib/code/engine/external";
import { netChanges } from "@/lib/code/engine/review";
import {
  DEFAULT_HOOKS,
  migrateHooks,
  type Hook,
  type PermissionMode,
  type PolicyDecision,
  type ToolPolicy,
} from "@/lib/code/engine/permissions";
import { codeSessions, takeLegacySessions, type CodeSessionMeta } from "@/lib/code/sessions";
import { getModelById } from "@/lib/catalog";
import type { ChatMessage as RouterMsg } from "@/lib/router";
import type { LoopMessage, WireEvent } from "@/lib/agent-core/loop";
import type { TermLine } from "@/components/code/terminal";
import type { ChangeSet, Hunk, LegacyUiEvent, TraceEvent } from "@/lib/engine/types";
import { applyHunkDecisions, buildChangeSet } from "@/lib/engine/changeset";
import { appendTrace, patchTraceEvent, projectUiEvents, type TraceInput } from "@/lib/engine/trace";
import { buildHandoffBrief, compactHistory, estimateTokens } from "@/lib/engine/context";
import { mergeRoles, type AgentRole } from "@/lib/engine/orchestrator";
import { expandTemplate, matchTemplateInput } from "@/lib/engine/templates";
import { messageCostUsd } from "@/lib/chat/cost";
import { postSSE } from "@/lib/sse-client";
import { outputBudget } from "@/lib/chat/continuation";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { formatArgsForReview } from "@/lib/mcp/approval";

export type WsStatus = "idle" | "booting" | "ready" | "fallback" | "missing" | "error";

export type UiEvent = LegacyUiEvent;

export interface CheckpointMeta {
  id: string;
  label: string;
  ts: number;
  turnId: string | null;
  sessionId: string | null;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const MANUAL_CMD_TIMEOUT = 300_000;
const MAX_MAP_FILES = 400;
const MAX_MAP_FILE_BYTES = 100_000;

interface CodeState {
  status: WsStatus;
  bootNote: string;
  wsKind: "webcontainer" | "memory" | null;
  project: ProjectMeta | null;

  trace: TraceEvent[];
  /** Projection of `trace` for the row components (kept in lockstep). */
  events: UiEvent[];
  running: boolean;
  history: RouterMsg[];
  /** The agent's checklist for the current conversation. */
  todos: Todo[];
  /** The last turn's report. */
  report: TurnReport | null;

  paths: string[];
  changedMap: Record<string, "new" | "modified">;
  activePath: string | null;
  buffer: string;
  savedBuffer: string;

  terminal: TermLine[];
  shells: ShellInfo[];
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
  /** The last turn's edits, reviewable hunk by hunk until the next turn starts. */
  pendingChangeSet: ChangeSet | null;
  resolveChangeSet: (hunks: Hunk[] | null) => Promise<void>;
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

  previewUrl: string | null;
  dismissPreview: () => void;

  boot: (projectId: string) => Promise<void>;
  refreshTree: () => Promise<void>;
  selectFile: (path: string) => Promise<void>;
  setBuffer: (v: string) => void;
  saveActiveFile: () => Promise<void>;
  /** Push pending writes to storage (before export or leaving). */
  flushFiles: () => Promise<void>;

  runTask: (goal: string, keyHeaders: Record<string, string>) => Promise<void>;
  stop: () => void;
  clearConversation: () => void;

  runManualCommand: (cmd: string) => Promise<void>;
  killShell: (id: string) => void;
  clearTerminal: () => void;

  handoff: () => string;
  ingestEscalation: (
    payload: import("@/lib/chat/escalate").EscalationPayload,
    keyHeaders: Record<string, string>,
  ) => Promise<void>;

  revertChange: (id: string) => Promise<void>;
  /** Put back the code, the conversation, or both, as they were before a turn. */
  rewind: (checkpointId: string, what: "code" | "conversation" | "both") => Promise<void>;
  restoreCheckpoint: (id: string) => Promise<void>;
}

// ── Module plumbing (not reactive) ──────────────────────────────────────────

let raw: Workspace | null = null;
let ws: PersistedWorkspace | null = null;
let shells: ShellManager | null = null;
let serverListener = false;
let abortCtrl: AbortController | null = null;
let approvalResolve: ((ok: boolean) => void) | null = null;
let planResolve: ((d: PlanDecision) => void) | null = null;
let questionResolve: ((a: string) => void) | null = null;
let steeringBuf: string[] = [];
/** What the agent has read, and which notes it has seen: per conversation. */
let seen = new Set<string>();
let memoryShown = new Set<string>();

const pending = new Map<string, { text: string; reasoning: string }>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let termBuf = "";
let termTimer: ReturnType<typeof setTimeout> | null = null;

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

      const appendTerminal = (text: string) => {
        termBuf += text;
        if (termTimer == null)
          termTimer = setTimeout(() => {
            termTimer = null;
            const chunk = termBuf;
            termBuf = "";
            if (!chunk) return;
            const lines: TermLine[] = chunk
              .split("\n")
              .filter((l, i, arr) => l.trim() !== "" || i < arr.length - 1)
              .map((text) => ({
                text,
                tone: text.startsWith("$ ") || text.startsWith(">>> ") ? ("cmd" as const) : undefined,
              }));
            set((s) => ({ terminal: [...s.terminal, ...lines].slice(-800) }));
          }, 80);
      };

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
          name: existing?.name ?? (firstUser?.text.slice(0, 48) || "Session"),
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

      /** Re-read the open file after something else may have changed it. */
      const syncOpenFile = async () => {
        const { activePath } = get();
        if (!activePath || !ws) return;
        try {
          const content = await ws.readFile(activePath);
          if (content !== get().savedBuffer) set({ buffer: content, savedBuffer: content });
        } catch {
          set({ activePath: null, buffer: "", savedBuffer: "" });
        }
      };

      const loadSessionState = (state: { trace: TraceEvent[]; history: RouterMsg[]; todos?: Todo[] }) => {
        seen = new Set();
        memoryShown = new Set();
        set({
          trace: state.trace,
          events: projectUiEvents(state.trace),
          history: state.history,
          todos: state.todos ?? [],
          report: null,
          pendingChangeSet: null,
        });
      };

      return {
        status: "idle",
        bootNote: "",
        wsKind: null,
        project: null,
        trace: [],
        events: [],
        running: false,
        history: [],
        todos: [],
        report: null,
        paths: [],
        changedMap: {},
        activePath: null,
        buffer: "",
        savedBuffer: "",
        terminal: [],
        shells: [],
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
          if (allow && always) set((s) => ({ toolPolicy: { ...s.toolPolicy, [pa.name]: "allow" } }));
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

        pendingChangeSet: null,
        async resolveChangeSet(hunks) {
          const cs = get().pendingChangeSet;
          if (!cs || !ws) return;
          set({ pendingChangeSet: null });
          if (hunks === null) {
            await get().rewind(cs.checkpointId, "code");
            pushTrace({ kind: "changeset", id: uid(), changeSetId: cs.id, label: cs.label, status: "reverted" });
            return;
          }
          if (hunks.every((h) => h.accepted)) {
            pushTrace({ kind: "changeset", id: uid(), changeSetId: cs.id, label: cs.label, status: "applied" });
            return;
          }
          const nets = netChanges(cs.records);
          const skipped: string[] = [];
          for (const net of nets) {
            const fileHunks = hunks.filter((h) => h.path === net.path);
            if (fileHunks.every((h) => h.accepted)) continue;
            const current = await ws.readFile(net.path).catch(() => null);
            // Changed again since the turn (by hand, or a command): the hunks
            // no longer describe the file, so it is left alone.
            if (current !== net.after) {
              skipped.push(net.path);
              continue;
            }
            const next = applyHunkDecisions(net.before ?? "", fileHunks);
            if (net.before === null && fileHunks.every((h) => !h.accepted)) await ws.deleteFile(net.path);
            else await ws.writeFile(net.path, next);
            const change: ChangeRecord = { id: uid(), path: net.path, before: current, after: next, tool: "editor", ts: Date.now() };
            set((s) => {
              const changes = [...s.changes, change];
              return { changes, changedMap: recomputeChanged(changes) };
            });
          }
          await get().refreshTree();
          await syncOpenFile();
          pushTrace({ kind: "changeset", id: uid(), changeSetId: cs.id, label: cs.label, status: "applied" });
          if (skipped.length)
            systemNote(`Left ${skipped.join(", ")} as it is: it changed after the turn, so its hunks no longer apply.`, "error");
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
        dismissPreview: () => set({ previewUrl: null }),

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
            const files = await readProjectFiles(pid);
            const boot = await getWorkspace();
            raw = boot.workspace;
            await raw.reset(files);
            ws = persistWorkspace(raw, files, (c) => applyFileChanges(pid, c), {
              onError: (e) => systemNote(`Could not save a file to browser storage: ${(e as Error).message}`, "error"),
            });
            // Commands, Python and the agent all change files; whatever reaches
            // storage refreshes the tree and the open editor.
            ws.onPersisted((changed) => {
              void get().refreshTree();
              const open = get().activePath;
              if (open && changed.includes(open) && !get().running) void syncOpenFile();
            });
            shells?.killAll();
            shells = new ShellManager(() => ws!, appendTerminal);
            shells.subscribe((list) => set({ shells: list }));
            if (!serverListener) {
              serverListener = true;
              raw.onServerReady((port, url) => {
                set({ previewUrl: url });
                appendTerminal(`[server ready on port ${port}] ${url}\n`);
              });
            }
            void updateProject(pid, { openedAt: Date.now() });
            set({
              project: meta,
              status: raw.kind === "webcontainer" ? "ready" : "fallback",
              bootNote: boot.note,
              wsKind: raw.kind,
              changes: [],
              changedMap: {},
              terminal: [],
              shells: [],
              activePath: null,
              buffer: "",
              savedBuffer: "",
              previewUrl: null,
            });
            await get().refreshTree();
            const first = get().paths.includes("README.md") ? "README.md" : get().paths.includes("ATLAS.md") ? "ATLAS.md" : get().paths[0];
            if (first) await get().selectFile(first);

            await afterHydration();
            // Sessions saved by the old localStorage driver join the first project opened.
            for (const legacy of takeLegacySessions(pid)) await codeSessions.save(legacy.meta, legacy.state).catch(() => {});
            const list = await codeSessions.list(pid).catch(() => []);
            set({ sessions: list, sessionId: null, trace: [], events: [], history: [], todos: [], report: null });
            const last = get().lastSession[pid];
            if (last && list.some((s) => s.id === last)) await get().openSession(last);
            await refreshCheckpoints();

            // Dependencies are not saved with the project; put them back.
            if (raw.kind === "webcontainer" && files["package.json"]) {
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
          set({ paths: files.map((f) => f.path) });
        },

        async selectFile(path) {
          if (!ws) return;
          try {
            const content = isTextPath(path) ? await ws.readFile(path) : "(binary file)";
            set({ activePath: path, buffer: content, savedBuffer: content });
          } catch (e) {
            set({ activePath: path, buffer: `// failed to read ${path}: ${(e as Error).message}`, savedBuffer: "" });
          }
        },

        setBuffer(v) {
          set({ buffer: v });
        },

        async saveActiveFile() {
          const { activePath, buffer, savedBuffer } = get();
          if (!ws || !activePath || buffer === savedBuffer) return;
          await ws.writeFile(activePath, buffer);
          const change: ChangeRecord = { id: uid(), path: activePath, before: savedBuffer, after: buffer, tool: "editor", ts: Date.now() };
          set((s) => {
            const changes = [...s.changes, change];
            return { savedBuffer: buffer, changes, changedMap: recomputeChanged(changes) };
          });
        },

        async flushFiles() {
          await ws?.flush();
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
            const res = compactHistory(get().history, { keepLastTurns: 6 });
            if (res.compacted) {
              set({ history: res.history });
              pushTrace({ kind: "compaction", id: uid(), beforeTokens: res.beforeTokens, afterTokens: res.afterTokens, note: "compacted on request" });
              await persistSession();
            } else systemNote("Nothing to compact yet.");
            return;
          }
          const tmpl = matchTemplateInput(typed);
          const goal = typed.startsWith("/init") ? INIT_GOAL : tmpl ? expandTemplate(tmpl.template, tmpl.arg) : typed;

          steeringBuf = [];
          const turnId = uid();
          const changeMark = get().changes.length;
          set({ running: true, runCostUsd: 0, runTokens: 0, report: null, pendingChangeSet: null });

          // Checkpoint before anything changes: the files, and how far the
          // conversation had got.
          let checkpointId: string | null = null;
          try {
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
            checkpointId = cp.id;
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
            const { content: message, attached } = await expandMentions(goal, paths, (p) => w.readFile(p).catch(() => null));
            for (const p of attached) seen.add(p);

            // Between-turn compaction near the context window.
            let history = get().history;
            const ctxWindow = getModelById(modelId)?.contextWindow ?? 128_000;
            if (estimateTokens(history) > ctxWindow * 0.6) {
              const res = compactHistory(history);
              if (res.compacted) {
                history = res.history;
                set({ history });
                pushTrace({ kind: "compaction", id: uid(), beforeTokens: res.beforeTokens, afterTokens: res.afterTokens, note: "compacted near the context limit" });
              }
            }

            // Project notes, the repository map and sub-agent roles.
            const notes = await w.readFile("ATLAS.md").catch(() => null);
            const mapFiles = await Promise.all(
              listed.slice(0, MAX_MAP_FILES).map(async (f) => ({
                path: f.path,
                content: isTextPath(f.path) && f.size <= MAX_MAP_FILE_BYTES ? await w.readFile(f.path).catch(() => undefined) : undefined,
              })),
            );
            let roles: Record<string, AgentRole> = mergeRoles([]);
            const agentFiles = paths.filter((p) => p.startsWith(".atlas/agents/") && p.endsWith(".md"));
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
              mode: get().mode,
              notes,
              repoMap: buildRepoMap(mapFiles),
              shells: shells.describeRunning(),
              roles: Object.values(roles).map((r) => ({ id: r.id, name: r.name, readonly: r.readonly })),
              extra: external?.promptBlocks,
            });

            const maxTokens = outputBudget(getModelById(modelId)?.maxOutput, 8_192);
            const result = await runCodeTurn(
              {
                stream: (mid, messages, tools) =>
                  postSSE<WireEvent>(
                    "/api/v1/router/chat",
                    {
                      modelId: mid,
                      messages,
                      temperature: 0.2,
                      maxTokens,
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
                runPython: (code) => runPython(code, w),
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
                      pending.set(ev.id, { text: "", reasoning: "" });
                      pushTrace({ kind: "assistant", id: ev.id, text: "", reasoning: "", streaming: true });
                      break;
                    case "text": {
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
                    case "tool_start":
                      pushTrace({ kind: "tool", id: ev.id, name: ev.name, args: ev.args, status: "running" });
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
                        const last = recs[recs.length - 1];
                        if (last.path === get().activePath && last.after !== null) {
                          set({ buffer: last.after, savedBuffer: last.after });
                        } else if (last.after !== null) {
                          void get().selectFile(last.path);
                        }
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
                      break;
                    case "mode":
                      set({ mode: ev.mode });
                      break;
                    case "review":
                      pushTrace({ kind: "review", id: uid(), outcome: ev.outcome, text: ev.text, modelId: ev.modelId });
                      break;
                    case "done":
                      set({ report: ev.report });
                      pushTrace({ kind: "report", id: uid(), report: ev.report });
                      break;
                    case "error":
                      pushTrace({ kind: "system", id: uid(), text: ev.message, tone: ev.code === "aborted" ? "info" : "error" });
                      break;
                  }
                },
              },
            );

            set({ history: [...history, ...(result.messages as RouterMsg[])] });

            // The turn's edits, reviewable hunk by hunk until the next turn.
            if (checkpointId && result.report.files.length) {
              const sinceTurn = get().changes.slice(changeMark).filter((c) => c.tool !== "editor");
              const cs = buildChangeSet(uid(), turnId, checkpointId, shortLabel(typed), sinceTurn);
              if (cs.hunks.length) set({ pendingChangeSet: cs });
            }
          } catch (e) {
            if ((e as Error).name !== "AbortError") systemNote((e as Error).message, "error");
          } finally {
            if (flushTimer != null) {
              clearTimeout(flushTimer);
              flushPending();
            }
            set({ running: false, pendingApproval: null, pendingPlan: null, pendingQuestion: null });
            approvalResolve = null;
            planResolve = null;
            questionResolve = null;
            abortCtrl = null;
            await w.flush().catch(() => {});
            await syncOpenFile();
            await persistSession();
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
          ws?.killActive();
          set({ running: false });
        },

        clearConversation() {
          seen = new Set();
          memoryShown = new Set();
          set({ trace: [], events: [], history: [], todos: [], report: null, sessionId: null, pendingChangeSet: null });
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

        async runManualCommand(cmd) {
          if (!ws || !shells || !cmd.trim()) return;
          const command = cmd.trim();
          // A dev server typed by hand must not hold the terminal hostage.
          if (/^(npm|pnpm|yarn)\s+(run\s+)?(dev|start|serve|preview)\b|^npx\s+(vite|serve|http-server)|^node\s+\S*server/.test(command)) {
            await shells.start(command);
            return;
          }
          appendTerminal(`$ ${command}\n`);
          const res = await ws.exec(command, appendTerminal, MANUAL_CMD_TIMEOUT);
          appendTerminal(res.timedOut ? `[timed out]\n` : res.code !== 0 ? `[exit ${res.code}]\n` : "");
          await get().refreshTree();
          await syncOpenFile();
        },

        killShell(id) {
          shells?.kill(id);
        },

        clearTerminal() {
          set({ terminal: [] });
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
          await syncOpenFile();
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
            const plan = planRestore(await readProjectFiles(pid), cp);
            for (const p of plan.remove) await ws.deleteFile(p).catch(() => {});
            for (const [p, c] of Object.entries(plan.write)) await ws.writeFile(p, c);
            await ws.flush();
            set({ changes: [], changedMap: {}, pendingChangeSet: null });
            await get().refreshTree();
            await syncOpenFile();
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
      version: 3,
      migrate: (state, version) => {
        const s = (state ?? {}) as Record<string, unknown>;
        if (version < 2) s.modelId = "";
        if (version < 3) {
          s.mode = s.mode === "plan" ? "plan" : "acceptEdits";
          s.toolPolicy = {};
          s.hooks = Array.isArray(s.hooks) ? migrateHooks(s.hooks as Hook[]) : DEFAULT_HOOKS;
          delete s.sessionId;
        }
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
