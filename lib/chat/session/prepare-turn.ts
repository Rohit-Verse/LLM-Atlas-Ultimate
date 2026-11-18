/**
 * Everything a chat turn decides before its first request goes out.
 *
 * This used to be the first three hundred lines of `streamInto` in
 * `components/chat/chat-client.tsx`: a closure that read a dozen hooks, awaited
 * five stores and produced the system prompt, the tool set, the tool protocol
 * and the budget. None of that needs React. Pulled out here it takes a plain
 * snapshot of the conversation and its settings plus the async stores it reads
 * (as ports), so it can be tested in node and called from a runner that is not
 * a component.
 *
 * It does no UI work. The caller decides what to show from what comes back.
 */
import { VOICE_PROMPT } from "@/lib/voice/speech-plan";
import { getModelById } from "@/lib/catalog";
import { applyFold, hasFoldedContext, type FoldSummary } from "@/lib/chat/compact";
import { detectBuildIntent, resolveAgentic, type AgenticMode } from "@/lib/chat/agentic";
import { BuildBudget, limitsFor, maxMsFor, roundsFor } from "@/lib/chat/build-budget";
import { lexicalEmbedder } from "@/lib/chat/embed";
import type { ExecRuntime } from "@/lib/chat/exec/runtime";
import { recallMemories, type MemoryItem } from "@/lib/chat/memory";
import { memoryDirectoryBlock, type MemoryFile } from "@/lib/chat/memory-fs";
import type { resolveProjectContext } from "@/lib/chat/rag";
import { toRouterMessages, type RouterMsg } from "@/lib/chat/request";
import { toolProtocolFor, toolSupportFor } from "@/lib/chat/tool-support";
import { toolDefsFor, type ToolAvailability } from "@/lib/chat/tools";
import { ACTIONS_BUDGET } from "@/lib/chat/turn-actions";
import type { ChatMessage, WebSource } from "@/lib/chat/types";
import { buildWorkspaceContext } from "@/lib/chat/workspace/context";
import type { BuildStores } from "@/lib/chat/workspace/fs";
import type { WorkspaceSnapshot } from "@/lib/chat/workspace/types";
import { connectorToolDefs, connectorsIndexBlock, type BridgeConnector } from "@/lib/mcp/bridge";
import { isMcpToolName } from "@/lib/mcp/protocol";
import type { Skill } from "@/lib/skills/parse";
import { skillsIndexBlock } from "@/lib/skills/disclosure";
import { buildSystemPrompt, type ReasoningEffort, type StyleId } from "@/lib/store/settings-store";
import { toolIndexBlock } from "@/lib/tools/spec";
import type { ToolDef } from "@/lib/router";

/** The settings a turn reads. The settings store satisfies this as it is. */
export interface TurnSettings {
  style: StyleId;
  aboutYou: string;
  responseGuidance: string;
  displayName: string;
  memory: boolean;
  skills: boolean;
  webSearch: boolean;
  github: boolean;
  codeExecution: boolean;
  atlasTools: boolean;
  agenticMode: AgenticMode;
  reasoningEffort: ReasoningEffort;
}

/** The file of a build that is open in the artifact panel, latest version. */
export interface OpenArtifactSnapshot {
  path: string;
  artifact: { code: string; title: string; lang: string; type: string };
}

/** One artifact file and its versions, oldest first. */
export interface ArtifactFileSnapshot {
  path: string;
  versions: { code: string; lang: string; title?: string; type?: string }[];
}

export interface ProjectSnapshot {
  id: string;
  instructions: string;
  files: { name: string; text: string }[];
}

/** Feature flags this module reads, by name. */
export type TurnFlag = "turnActions";

export interface PrepareTurnInput {
  /** The assistant node being filled. Excluded from the history it is answering. */
  asstId: string;
  modelId: string;
  /** The active path at the moment the turn starts. */
  path: ChatMessage[];
  foldSummary: FoldSummary | null;
  /** Sources found by a pre-search, when one ran. Otherwise the last user turn's. */
  searchSources?: WebSource[];
  /** A plan step, framed for execution. Rides on the system prompt. */
  stepInstruction?: string;
  /** Instruction for a turn that resumes a build that ran out of rounds. */
  resumeInstruction?: string;
  /**
   * A closing user message sent with the request and never shown or saved.
   * For a turn that answers an assistant message rather than a user one (a
   * second opinion): without it the request ends on an assistant message, which
   * some providers treat as text to continue rather than a turn to answer.
   */
  followUp?: string;
  /** This turn will be read aloud: shape the answer for listening. */
  voice?: boolean;
  /** "" when there is no conversation yet. */
  conversationId: string;
  /** The per-conversation "Just answer" / "Build" override, if set. */
  agenticOverride: boolean | null;
  settings: TurnSettings;
  memItems: MemoryItem[];
  memorySummary?: string;
  incognito: boolean;
  project: ProjectSnapshot | null;
  connectors: BridgeConnector[];
  skillCount: number;
  openArtifact: OpenArtifactSnapshot | null;
  artifactFiles: ArtifactFileSnapshot[];
  toolSupport: { negatives: Record<string, number>; viaText: Record<string, number> };
  now: number;
}

/** The async stores a turn reads. Injected so tests can stand them in. */
export interface PrepareTurnPorts {
  flag: (name: TurnFlag) => boolean;
  workspaceSnapshot: (conversationId: string) => Promise<WorkspaceSnapshot>;
  bindWorkspace: (conversationId: string) => Promise<BuildStores>;
  listMemoryFiles: () => Promise<MemoryFile[]>;
  listEnabledSkills: () => Promise<Skill[]>;
  resolveProjectContext: typeof resolveProjectContext;
  createExecRuntime: () => Promise<ExecRuntime>;
}

export interface PreparedTurn {
  history: ChatMessage[];
  lastUser: ChatMessage | undefined;
  /** Sources the answer may cite, as handed to the request. */
  sources: WebSource[] | undefined;
  /** Whether turns were folded away, which offers `recall_context`. */
  foldedContext: boolean;
  buildMode: boolean;
  /** Set when detection, not the user, put the turn into build mode. */
  autoBuild: { reasons: string[] } | null;
  buildStores: BuildStores | null;
  system: string;
  routerMessages: RouterMsg[];
  toolAvailability: ToolAvailability;
  /** Every tool on offer, connectors included. Empty when none are. */
  offeredDefs: ToolDef[];
  toolProtocol: ReturnType<typeof toolProtocolFor>;
  reasoningEffort: Exclude<ReasoningEffort, "off"> | undefined;
  budget: BuildBudget;
  exec: ExecRuntime | undefined;
  openArtifact: OpenArtifactSnapshot["artifact"] | null;
  openArtifactPath: string | undefined;
  openArtifactFiles: { path: string; code: string; lang: string }[];
}

/** Build this turn's wire messages. Shared with the context meter. */
export function buildRequest(
  msgs: ChatMessage[],
  modelId: string,
  system: string,
  searchSources: WebSource[] | undefined,
  turnActions: boolean,
): RouterMsg[] {
  return toRouterMessages(msgs, {
    system,
    vision: !!getModelById(modelId)?.modalities.includes("vision"),
    searchSources,
    actions: turnActions ? ACTIONS_BUDGET : false,
  });
}

/** Additive context: a failure to read it never blocks the turn. */
async function optional<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

export async function prepareTurn(
  input: PrepareTurnInput,
  ports: PrepareTurnPorts,
): Promise<PreparedTurn> {
  const { settings, conversationId, modelId } = input;
  // Folded turns are replaced by one derived summary in their chronological
  // place. The transcript is unaffected — this only shrinks the request.
  const history = applyFold(
    input.path.filter((m) => m.id !== input.asstId),
    input.foldSummary,
  );
  // Read from the path, not from `history`: the fold summary is injected there
  // as a plain message, so by that point nothing is marked folded any more.
  const foldedContext = hasFoldedContext(input.path);
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const sources = input.searchSources ?? lastUser?.sources;
  const query = lastUser?.content ?? "";

  const memories = settings.memory
    ? recallMemories(input.memItems, query, 4).map((m) => m.content)
    : [];

  // Project knowledge: stuffed whole below the RAG threshold, retrieved above it.
  let projectInstructions: string | undefined;
  if (input.project) {
    const { context } = await ports.resolveProjectContext(
      {
        id: input.project.id,
        instructions: input.project.instructions,
        files: input.project.files,
      },
      query,
      lexicalEmbedder,
    );
    projectInstructions = context || undefined;
  }

  // Memory file PATHS only; the `memory` tool pulls a file when a turn needs it.
  const memoryDirectory = settings.memory
    ? (await optional(async () => memoryDirectoryBlock(await ports.listMemoryFiles()))) ||
      undefined
    : undefined;
  // Skills: names and descriptions only; the `skill` tool fetches a body.
  const skillsIndex = settings.skills
    ? (await optional(async () => skillsIndexBlock(await ports.listEnabledSkills()))) ||
      undefined
    : undefined;

  // The build workspace is read whenever one exists, not only in build mode: a
  // conversation that built something and then left build mode still has to
  // see what it built. An empty workspace adds nothing to the prompt.
  let workspaceContext: string | undefined;
  let workspaceFileCount = 0;
  if (conversationId) {
    const snapshot = await optional(() => ports.workspaceSnapshot(conversationId));
    if (snapshot) {
      workspaceFileCount = snapshot.files.length;
      workspaceContext = buildWorkspaceContext(snapshot) || undefined;
    }
  }

  // Decided here rather than at the composer, so regenerate and edit-branch
  // inherit the verdict of the send they came from.
  const intent = detectBuildIntent({
    text: query,
    attachments: lastUser?.attachments?.map((a) => ({ kind: a.kind, name: a.name })),
    workspaceFileCount,
    hasOpenArtifact: !!input.openArtifact,
  });
  const agentic = resolveAgentic(settings.agenticMode, input.agenticOverride, intent);
  const buildMode = agentic.build && !!conversationId;

  // Knowing the build is there is context; being able to write to it is a
  // capability, so the stores are bound only in build mode.
  const buildStores =
    buildMode && conversationId
      ? ((await optional(() => ports.bindWorkspace(conversationId))) ?? null)
      : null;

  const base = buildSystemPrompt({
    style: settings.style,
    aboutYou: settings.aboutYou,
    responseGuidance: settings.responseGuidance,
    displayName: settings.displayName,
    projectInstructions,
    memories,
    memorySummary: settings.memory ? input.memorySummary : undefined,
    memoryDirectory,
    skillsIndex,
    connectorsIndex: connectorsIndexBlock(input.connectors) || undefined,
    incognito: input.incognito,
    buildMode,
    workspaceContext,
    hasFoldedContext: foldedContext,
  });

  const openArtifact = input.openArtifact?.artifact ?? null;
  const openArtifactFiles = input.artifactFiles
    .map((f) => {
      const v = f.versions[f.versions.length - 1];
      return v ? { path: f.path, code: v.code, lang: v.lang } : null;
    })
    .filter((f): f is { path: string; code: string; lang: string } => f != null);

  const toolAvailability: ToolAvailability = {
    webSearch: settings.webSearch,
    hasProject: !!input.project,
    memory: settings.memory,
    hasSkills: settings.skills && input.skillCount > 0,
    github: settings.github,
    hasArtifact: !!openArtifact,
    buildMode,
    codeExecution: settings.codeExecution && !!conversationId,
    hasFoldedContext: foldedContext,
    // Three parallel model runs is the most expensive thing one call can do, so
    // it is offered only where a dollar ceiling and its meter are already shown.
    subagents: buildMode,
    atlasTools: settings.atlasTools,
  };

  // The interpreter's download happens on first use, not here.
  const exec = toolAvailability.codeExecution
    ? await ports.createExecRuntime()
    : undefined;
  // Derived from the registry, never restated: a hand-kept list of which
  // switches imply tools had already drifted from what the registry offers.
  // Asking the user and keeping a checklist ride along with a turn that is
  // already using tools: a turn with every switch off stays tool-free, which is
  // what a model without tool support needs.
  const usesTools =
    toolDefsFor(toolAvailability).length > 0 || connectorToolDefs(input.connectors).length > 0;
  if (usesTools) {
    toolAvailability.askUser = true;
    toolAvailability.todos = !buildMode;
  }
  const offeredDefs = [...toolDefsFor(toolAvailability), ...connectorToolDefs(input.connectors)];
  // The learned state only picks which protocol to try first; the router
  // carries tools through the prompt for a route that refuses them natively.
  const toolProtocol = toolProtocolFor(
    toolSupportFor(
      getModelById(modelId),
      input.toolSupport.negatives,
      input.now,
      input.toolSupport.viaText,
    ),
  );
  // Connector names are left out: `connectorsIndex` already names them.
  const toolIndex = offeredDefs.length
    ? toolIndexBlock(offeredDefs.map((d) => d.function.name).filter((n) => !isMcpToolName(n)))
    : "";
  // Riders go on the system prompt, not into the thread: they are machinery.
  const rider = input.stepInstruction ?? input.resumeInstruction;
  const system = [base, toolIndex, rider, input.voice ? VOICE_PROMPT : ""]
    .filter(Boolean)
    .join("\n\n");
  const routerMessages = buildRequest(
    history,
    modelId,
    system,
    sources,
    ports.flag("turnActions"),
  );
  if (input.followUp) routerMessages.push({ role: "user", content: input.followUp });

  // Rounds and clock both follow the model: a million-token model should not be
  // stopped by a counter sized for a 128k one, and a 550B model can need nine
  // minutes for one long answer.
  const model = getModelById(modelId);
  const budget = new BuildBudget(
    limitsFor(buildMode, {
      ...(buildMode ? { maxRounds: roundsFor(model?.contextWindow) } : {}),
      maxMs: maxMsFor(model, limitsFor(buildMode)),
    }),
  );

  return {
    history,
    lastUser,
    sources,
    foldedContext,
    buildMode,
    autoBuild: agentic.auto ? { reasons: intent.reasons } : null,
    buildStores,
    system,
    routerMessages,
    toolAvailability,
    offeredDefs,
    toolProtocol,
    reasoningEffort: settings.reasoningEffort !== "off" ? settings.reasoningEffort : undefined,
    budget,
    exec,
    openArtifact,
    openArtifactPath: input.openArtifact?.path,
    openArtifactFiles,
  };
}
