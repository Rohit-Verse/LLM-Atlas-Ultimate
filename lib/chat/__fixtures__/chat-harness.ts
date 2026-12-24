/**
 * A chat with everything but the network, the screen and the model.
 *
 * The parts of a turn have tests of their own. What those cannot show is
 * whether a page asked for in one message can be changed in the next, which is
 * a property of all of them together. So this puts a turn together the way
 * `use-chat-turns.ts` does, from the real modules, and only the stream is
 * scripted.
 */
import { IDBFactory } from "fake-indexeddb";
import type { WireEvent } from "@/lib/agent-core/loop";
import { listArtifactsForConversation, listVersions, pathOf, resetArtifactDb } from "@/lib/chat/artifact-repo";
import { resetIncognito } from "@/lib/chat/incognito";
import { filesInText, toolFiles } from "@/lib/chat/made-files";
import { partsOf } from "@/lib/chat/parts";
import { afterTurn } from "@/lib/chat/session/after-turn";
import { prepareTurn, type PreparedTurn, type TurnSettings } from "@/lib/chat/session/prepare-turn";
import { EMPTY_RUN_METERS } from "@/lib/chat/session/run-store";
import { runChatTurn, type TurnResult } from "@/lib/chat/session/run-turn";
import { makeChatToolRunner } from "@/lib/chat/session/tool-runner";
import type { ChatMessage } from "@/lib/chat/types";
import { bindWorkspace } from "@/lib/chat/workspace/fs";
import { resetWorkspaceRepo, workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { resetWorkspaceDb } from "@/lib/chat/workspace/repo-idb";
import type { ExecRuntime } from "@/lib/chat/exec/runtime";
import { adoptFiles } from "@/lib/chat/workspace/sync";

export const MODEL = "nemotron-3-ultra-550b";

export function freshStores() {
  globalThis.indexedDB = new IDBFactory();
  resetArtifactDb();
  resetWorkspaceDb();
  resetWorkspaceRepo();
  resetIncognito();
}

let calls = 0;
/** A tool call as it arrives. */
export const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `t${++calls}`, name, arguments: JSON.stringify(args) });
export const write = (path: string, file_text: string) => call("workspace", { command: "create", path, file_text });
export const text = (t: string): WireEvent => ({ type: "delta", text: t });

const SETTINGS: TurnSettings = {
  style: "default",
  aboutYou: "",
  responseGuidance: "",
  displayName: "",
  memory: false,
  skills: false,
  webSearch: false,
  github: false,
  codeExecution: false,
  atlasTools: false,
  agenticMode: "auto",
  reasoningEffort: "off",
};

export interface Said {
  reply: ChatMessage;
  turn: PreparedTurn;
  result: TurnResult;
  /** What was asked of the model, one for each round. */
  bodies: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] }[];
  /** The files the reply made or changed. */
  changed: string[];
}

/** What the model sends, and what to look at in between: a function is waited for before the next words come. */
export type Round = (WireEvent | (() => Promise<void>))[];

export function openChat(id = "c1") {
  let thread: ChatMessage[] = [];
  /** Replies that were tried again. */
  const gone = new Map<string, ChatMessage>();
  const left = () => new Set([...gone.keys()].filter((g) => !thread.some((m) => m.id === g)));

  interface Over {
    openFile?: string;
    settings?: Partial<TurnSettings>;
    /** More of the question than its words. */
    question?: Partial<ChatMessage>;
    /** The Python of the turn. */
    python?: ExecRuntime;
  }

  /** Say something, and let the model answer with these rounds. */
  function say(message: string, rounds: Round[], over: Over = {}): Promise<Said> {
    const n = thread.length;
    thread = [...thread, { id: `q${n}`, role: "user", content: message, createdAt: n, ...over.question }];
    return answer(`r${n}`, rounds, over);
  }

  /** Have the last question answered once more, beside the answer it has. */
  function again(rounds: Round[], over: Over = {}): Promise<Said> {
    const old = thread[thread.length - 1];
    gone.set(old.id, old);
    thread = thread.slice(0, -1);
    return answer(`${old.id}-again`, rounds, over);
  }

  async function answer(asstId: string, rounds: Round[], over: Over): Promise<Said> {
    let reply: ChatMessage = { id: asstId, role: "assistant", content: "", createdAt: thread.length };
    thread = [...thread, reply];

    const turn = await prepareTurn(
      {
        asstId,
        modelId: MODEL,
        path: thread,
        left: left(),
        foldSummary: null,
        conversationId: id,
        settings: { ...SETTINGS, ...over.settings },
        memItems: [],
        incognito: false,
        project: null,
        connectors: [],
        openFile: over.openFile,
        toolSupport: { negatives: {}, viaText: {} },
        now: 0,
      },
      {
        flag: () => false,
        adoptFiles,
        workspaceSnapshot,
        bindWorkspace,
        listMemoryFiles: async () => [],
        listEnabledSkills: async () => [],
        resolveProjectContext: async () => ({ context: "", retrieved: false }),
        pythonFor: async () => over.python ?? ({} as never),
      },
    );

    const bodies: Said["bodies"] = [];
    const ctrl = new AbortController();
    const post = (body: Record<string, unknown>) => {
      const events = rounds[bodies.length] ?? [text("Done.")];
      bodies.push(structuredClone(body) as Said["bodies"][number]);
      return (async function* () {
        for (const e of events) {
          if (typeof e === "function") await e();
          else yield e;
        }
        yield { type: "done", finishReason: events.some((e) => typeof e !== "function" && e.type === "tool_call") ? "tool_calls" : "stop" } as WireEvent;
      })();
    };
    const runner = makeChatToolRunner({
      modelId: MODEL,
      conversationId: id,
      asstId,
      signal: ctrl.signal,
      turn,
      settings: { webSearch: false, memory: false, github: false },
      project: null,
      connectors: [],
      atlas: () => undefined,
      search: async () => ({ sources: [] }),
      post,
      costOf: () => 0,
      toolPolicy: () => ({}),
      requestApproval: async () => true,
      host: {
        onBlobWritten: (file) => {
          reply = { ...reply, producedFiles: [...(reply.producedFiles ?? []).filter((f) => f.path !== file.path), file] };
        },
        onTodos: (todos) => {
          reply = { ...reply, todos };
        },
      },
    });
    let meters = EMPTY_RUN_METERS;
    const result = await runChatTurn({
      asstId,
      modelId: MODEL,
      conversationId: id,
      turn,
      resumeCount: 0,
      ctrl,
      post,
      runTool: runner.runTool,
      trimTranscript: false,
      sink: {
        patch: (p) => {
          reply = { ...reply, ...p };
        },
        persist: async () => {},
        current: () => reply,
      },
      callbacks: {
        onMeters: (update) => {
          meters = update(meters);
        },
        onClock: () => {},
        onKeyRequired: () => {},
        onToolsUnsupported: () => {},
        onToolsViaText: () => {},
        onWarning: () => {},
        onComplete: () => {},
      },
    });
    const changed = await afterTurn(
      { convId: id, asstId, modelId: MODEL, finalText: reply.content, files: filesInText(reply), toolWrote: toolFiles(partsOf(reply)), left: turn.left, errored: !!reply.error, title: null, index: null },
      { post, currentTitle: () => undefined, rename: () => {} },
    );
    thread = [...thread.slice(0, -1), reply];
    return { reply, turn, result, bodies, changed };
  }

  return { id, say, again, thread: () => thread, left, replace: (next: ChatMessage[]) => void (thread = next) };
}

/** The files of a chat as they are now, by path. */
export const filesNow = async (id = "c1") => Object.fromEntries((await workspaceSnapshot(id)).files.map((f) => [f.path.replace("/workspace/", ""), f.content]));

/** Every version of every file, oldest first. */
export async function historyNow(id = "c1"): Promise<Record<string, string[]>> {
  const rows = await listArtifactsForConversation(id);
  return Object.fromEntries(await Promise.all(rows.map(async (r) => [pathOf(r), (await listVersions(r.id)).map((v) => v.code)] as const)));
}
