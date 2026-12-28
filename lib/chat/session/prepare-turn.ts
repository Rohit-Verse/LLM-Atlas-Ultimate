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
import { THINKING, thinkingTokens } from "@/lib/agent-core/thinking";
import { isQuick } from "@/lib/chat/quick";
import { answerIn } from "@/lib/language";
import { getModelById } from "@/lib/catalog";
import { intrinsicAccess } from "@/lib/catalog/availability";
import { applyFold, hasFoldedContext, type FoldSummary } from "@/lib/chat/compact";
import { aboutModels, askedFor, detectBuildIntent, isBuild, leavesOpen, takesSteps, wantsLook, wantsPython, type AgenticMode } from "@/lib/chat/agentic";
import { BuildBudget, limitsFor, maxMsFor } from "@/lib/chat/build-budget";
import type { ExecRuntime } from "@/lib/chat/exec/runtime";
import { filesAtHand, type FileAtHand } from "@/lib/chat/files/at-hand";
import { isExecutable } from "@/lib/chat/artifact-sandbox";
import { fileKind } from "@/lib/chat/file-kinds";
import { attachedTo, type Attached } from "@/lib/chat/files/chat-files";
import { longFiles, pagesToShow, pdfsOf } from "@/lib/chat/files/long";
import { asksAboutMemory, extractMemory, recallMemories, type MemoryItem } from "@/lib/chat/memory";
import { memoryNotes, type MemoryFile } from "@/lib/chat/memory-fs";
import { restsOnFacts } from "@/lib/chat/needs-web";
import { describeProject } from "@/lib/projects/knowledge";
import type { ProjectText, StoredProjectFile } from "@/lib/projects/files";
import { toRouterMessages, type RequestOptions, type RouterMsg } from "@/lib/chat/request";
import { toolProtocolFor, toolSupportFor } from "@/lib/chat/tool-support";
import { toolDefsFor, type ToolAvailability } from "@/lib/chat/tools";
import type { Attachment, ChatMessage, Used, WebSource } from "@/lib/chat/types";
import { buildWorkspaceContext, openFileContext, withoutOldCode } from "@/lib/chat/workspace/context";
import type { BuildStores } from "@/lib/chat/workspace/fs";
import { formatLedger, tasksFrom } from "@/lib/chat/workspace/tasks";
import type { WorkspaceSnapshot } from "@/lib/chat/workspace/types";
import { connectorToolDefs, connectorsIndexBlock, type BridgeConnector } from "@/lib/mcp/bridge";
import { isMcpToolName } from "@/lib/mcp/protocol";
import type { Skill } from "@/lib/skills/parse";
import { readOut, renderSkill, skillsFor, skillsIndexBlock } from "@/lib/skills/disclosure";
import { SourceBook } from "@/lib/agent-core/sources";
import { writeUp } from "@/lib/research/study";
import { recallSources } from "@/lib/chat/earlier-sources";
import { CHROME_NOTE } from "@/lib/computer/words";
import { buildSystemPrompt, type ReasoningEffort, type StyleId, type SystemContext } from "@/lib/store/settings-store";
import { toolIndexBlock } from "@/lib/tools/spec";
import type { ToolDef } from "@/lib/router";
import { helpsPlanning, PLAN_FIRST_NOTE, PLAN_TOOL } from "./plan-first";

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

/** The project a chat is in. What its files say is read when the turn begins. */
export interface ProjectSnapshot {
  id: string;
  name: string;
  instructions: string;
  notes: readonly string[];
}

/** Feature flags this module reads, by name. */

export interface PrepareTurnInput {
  /** The assistant node being filled. Excluded from the history it is answering. */
  asstId: string;
  modelId: string;
  /** The active path at the moment the turn starts. */
  path: ChatMessage[];
  /** The messages of lines that were left; see `leftBehind`. The chat's files go back to what they were without them. */
  left?: ReadonlySet<string>;
  foldSummary: FoldSummary | null;
  /** Sources found by a pre-search, when one ran. Otherwise the last user turn's. */
  searchSources?: WebSource[];
  /** Show a plan and wait for a yes before anything changes. */
  planFirst?: boolean;
  /** What the reply had found before it was cut off, when it is carried on. */
  carriedSources?: WebSource[];
  /**
   * A closing user message sent with the request and never shown or saved.
   * For a turn that answers an assistant message rather than a user one (a
   * second opinion): without it the request ends on an assistant message, which
   * some providers treat as text to continue rather than a turn to answer.
   */
  followUp?: string;
  /** One answer in words, without tools. */
  plain?: boolean;
  /** This turn will be read aloud: shape the answer for listening. */
  voice?: boolean;
  /** "" when there is no conversation yet. */
  conversationId: string;
  settings: TurnSettings;
  memItems: MemoryItem[];
  memorySummary?: string;
  incognito: boolean;
  project: ProjectSnapshot | null;
  connectors: BridgeConnector[];
  /** The file on screen, by name. */
  openFile?: string;
  /** What is on the page the conversation stands beside. */
  page?: string;
  toolSupport: { negatives: Record<string, number>; viaText: Record<string, number> };
  now: number;
}

/** Without what there was none of. */
function usedOf(u: Used): Used | undefined {
  const some = Object.entries(u).filter(([, v]) => (Array.isArray(v) ? v.length : v));
  return some.length ? Object.fromEntries(some) : undefined;
}

/** The async stores a turn reads. Injected so tests can stand them in. */
export interface PrepareTurnPorts {
  /** Whether the user's plan includes parallel sub-agents. Absent: it does. */
  subagentsAllowed?: () => boolean;
  /** Pages open in the Chrome window on the person's computer, and this is about one. */
  inChrome?: (asked: string) => boolean;
  /** Puts what is only in the history of the files among them; see `workspace/sync.ts`. */
  adoptFiles?: (conversationId: string, left?: ReadonlySet<string>) => Promise<void>;
  workspaceSnapshot: (conversationId: string) => Promise<WorkspaceSnapshot>;
  bindWorkspace: (conversationId: string) => Promise<BuildStores>;
  listMemoryFiles: () => Promise<MemoryFile[]>;
  listEnabledSkills: () => Promise<Skill[]>;
  projectFiles: (projectId: string) => Promise<{ files: StoredProjectFile[]; code: ProjectText[] }>;
  pythonFor: (conversationId: string) => Promise<ExecRuntime>;
  /** Everything an attached file says, also what its message does not have. */
  wholeText?: (a: Attachment) => Promise<string | undefined>;
  /** Pages of an attached PDF as pictures. */
  pagePictures?: (a: Attachment, pages: readonly number[]) => Promise<{ page: number; dataUrl: string }[]>;
}

export interface PreparedTurn {
  history: ChatMessage[];
  lastUser: ChatMessage | undefined;
  /** Sources the answer may cite, as handed to the request. */
  /** What it goes by beside the conversation, for the person to see. */
  used?: Used;
  /** The sources of the turn, each with its number. The tools add what they find. */
  cited: SourceBook;
  /** Whether turns were folded away, which offers `recall_context`. */
  foldedContext: boolean;
  /** The turn makes something: more rounds, more room, a checklist that is kept. */
  buildMode: boolean;
  /** The chat had files before this turn. */
  hasFiles: boolean;
  /** What was attached to the messages that lead here. */
  attached: Attached[];
  /** The files that only Python can open. */
  atHand: FileAtHand[];
  /** What the search for documents looks through: long attached files, and the project's. Empty when all of it was read out. */
  projectTexts: ProjectText[];
  /** A page of an attached PDF as a picture, for a model that sees. */
  pageOf?: (file: string, page: number) => Promise<string | undefined>;
  /** The project's files as they were brought in, for Python. */
  projectFiles: { path: string; blob: Blob }[];
  /** The messages of lines that were left. */
  left: ReadonlySet<string> | undefined;
  /** The chat's files, when the turn may change them. */
  stores: BuildStores | null;
  system: string;
  /** Its instructions instead, for as long as the person has not said yes to a plan. */
  planning?: string;
  routerMessages: RouterMsg[];
  toolAvailability: ToolAvailability;
  /** Every tool on offer, connectors included. Empty when none are. */
  offeredDefs: ToolDef[];
  toolProtocol: ReturnType<typeof toolProtocolFor>;
  reasoningEffort: Exclude<ReasoningEffort, "off"> | undefined;
  /** The most a free model may think before it writes. */
  thinkingTokens: number | undefined;
  budget: BuildBudget;
  exec: ExecRuntime | undefined;
}

/** Build this turn's wire messages. */
export function buildRequest(
  msgs: ChatMessage[],
  modelId: string,
  opts: Pick<RequestOptions, "system" | "searchSources" | "cite" | "python" | "pages">,
): RouterMsg[] {
  return toRouterMessages(msgs, { ...opts, vision: !!getModelById(modelId)?.modalities.includes("vision") });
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
  let history = applyFold(
    input.path.filter((m) => m.id !== input.asstId),
    input.foldSummary,
  );
  // Read from the path, not from `history`: the fold summary is injected there
  // as a plain message, so by that point nothing is marked folded any more.
  const foldedContext = hasFoldedContext(input.path);
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const searched = input.searchSources ?? lastUser?.sources;
  const research = searched?.length ? lastUser?.research : undefined;
  // A reply that is carried on keeps the numbers it has given.
  const cited = new SourceBook([...(input.carriedSources ?? []), ...(searched ?? [])]);
  const recalled = recallSources(history, cited);
  history = recalled.history;
  const query = lastUser?.content ?? "";
  /** With the request it goes on with, if that one never came to its end. */
  const asked = askedFor(input.path.filter((m) => m.id !== input.asstId));

  const memories = settings.memory
    ? recallMemories(input.memItems, query, 4).map((m) => m.content)
    : [];
  // Kept word for word the moment it was sent (`turns.ts`).
  const justSaved = settings.memory && !input.incognito ? extractMemory(query) : null;

  const { project } = input;
  const held = (project && (await optional(() => ports.projectFiles(project.id)))) || { files: [], code: [] };
  // What is asked in three words is about what was said before.
  const about = [asked, query].join("\n");
  const described = project ? describeProject({ ...project, ...held }, about, getModelById(modelId)?.contextWindow) : null;

  const model = getModelById(modelId);
  // Of a long file its message has only the beginning. The rest is read or searched.
  const long = (ports.wholeText && (await optional(() => longFiles(history, about, model?.contextWindow ?? 128_000, ports.wholeText!)))) || { history, toSearch: [], given: [], block: "" };
  history = long.history;
  const toSearch = [...long.toSearch, ...(described?.toSearch ?? [])];
  // What no text says is looked at, by a model that can.
  const pdfs = model?.modalities.includes("vision") && ports.pagePictures ? pdfsOf(history) : [];
  const pages: { label: string; url: string }[] = [];
  const newest = pdfs.find((p) => about.toLowerCase().includes(p.name.toLowerCase())) ?? pdfs.at(-1);
  if (newest) {
    const wanted = pagesToShow(newest, about, long.toSearch.find((f) => f.name === newest.name)?.text);
    if (wanted.length) for (const p of (await optional(() => ports.pagePictures!(newest, wanted))) ?? []) pages.push({ label: `Page ${p.page} of ${newest.name}`, url: p.dataUrl });
  }

  // Few notes are read out; of many, only the names, and the tool gets a file.
  const notes = settings.memory ? await optional(async () => memoryNotes(await ports.listMemoryFiles())) : undefined;
  // Otherwise nothing is there to look up, and what the person tells about
  // themselves along the way is offered to them for keeping after the answer.
  const memoryTool = settings.memory && (notes?.whole === false || (asksAboutMemory(query) && (!justSaved || /\bforget\b/i.test(query))));
  // Skills: names and descriptions only; the `skill` tool fetches a body.
  const offered = (settings.skills && (await optional(async () => skillsFor(await ports.listEnabledSkills(), asked)))) || [];

  // What the chat has made, whatever this turn turns out to be: a question about
  // a page is answered from the page.
  let files: WorkspaceSnapshot = { files: [], tasks: [] };
  if (conversationId) {
    await optional(async () => ports.adoptFiles?.(conversationId, input.left));
    files = (await optional(() => ports.workspaceSnapshot(conversationId))) ?? files;
    // The checklist of a reply that is tried again is not the one of this reply.
    if (input.left?.size && files.tasks.length) {
      const tasks = tasksFrom(conversationId, input.path.findLast((m) => m.todos?.length)?.todos ?? []);
      if (formatLedger(tasks) !== formatLedger(files.tasks)) {
        await optional(async () => (await ports.bindWorkspace(conversationId)).ledger.replace(tasks));
        files = { ...files, tasks };
      }
    }
  }
  const hasFiles = files.files.length > 0;

  // Decided here rather than at the composer, so regenerate and edit-branch
  // inherit the verdict of the send they came from.
  const intent = detectBuildIntent({
    text: asked,
    attachments: lastUser?.attachments?.filter((a) => !a.pointed).map((a) => ({ kind: a.kind, name: a.name })),
    workspaceFileCount: files.files.length,
  });
  const buildMode = isBuild(settings.agenticMode, intent) && !!conversationId;
  // A checklist is for work with parts, or with parts left over from last time.
  // For a page or two, and in front of a question, a small model kept the list
  // instead of doing the work.
  const steps =
    !!input.planFirst || (buildMode && (settings.agenticMode === "always" || takesSteps(asked) || files.tasks.some((t) => t.status !== "done")));
  const stores =
    (buildMode || hasFiles) && conversationId
      ? ((await optional(() => ports.bindWorkspace(conversationId))) ?? null)
      : null;
  history = withoutOldCode(history, files.files);

  // Only Python can do anything with these. A long table is for counting in, not for reading.
  const closed = !!lastUser?.attachments?.some((a) => !a.failed && (a.kind === "file" || (a.more && (a.kind === "csv" || a.kind === "xlsx"))));
  const ofProject = held.files.flatMap((f) => (f.file ? [{ path: f.name, blob: f.file }] : []));
  const inChat = filesAtHand(input.path);
  const atHand = [...ofProject.filter((f) => !inChat.some((x) => x.path === f.path)).map((f): FileAtHand => ({ path: f.path, size: f.blob.size, from: "project" })), ...inChat];
  const names = [...files.files.map((f) => f.path), ...(lastUser?.attachments?.filter((a) => !a.pointed).map((a) => a.name) ?? []), ...atHand.filter((f) => !f.from || (f.from === "project" && asked.toLowerCase().includes(f.path.toLowerCase()))).map((f) => f.path)];
  const forPython = closed || wantsPython(asked, names);
  const python = settings.codeExecution && !!conversationId && (!buildMode || forPython);
  // How to make the file that is wanted needs no asking. Without Python it is of no use.
  const recipes = readOut(offered);
  const skills = offered.filter((s) => !recipes.includes(s));

  const context: SystemContext = {
    style: settings.style,
    aboutYou: settings.aboutYou,
    responseGuidance: settings.responseGuidance,
    displayName: settings.displayName,
    projectInstructions: described?.rules || undefined,
    memories,
    memorySummary: settings.memory ? input.memorySummary : undefined,
    justSaved: justSaved ?? undefined,
    memoryDirectory: notes?.text || undefined,
    skillsIndex: [skillsIndexBlock(skills), ...(python ? recipes.map(renderSkill) : [])].filter(Boolean).join("\n\n") || undefined,
    connectorsIndex: connectorsIndexBlock(input.connectors) || undefined,
    incognito: input.incognito,
    buildMode,
    steps,
    files: !!stores && hasFiles,
    workspaceContext: buildWorkspaceContext(files, input.openFile, python ? atHand : []) || undefined,
    openFile: openFileContext(files.files, input.openFile, history) || undefined,
    hasFoldedContext: foldedContext,
  };

  const aboutAi = aboutModels(...input.path.slice(-5).map((m) => m.content));
  // Whoever pays for a model gets one that can tell when there is something to look up.
  const looksUp = !buildMode || aboutAi || restsOnFacts(asked) || (!!model && intrinsicAccess(model) !== "free");
  const inChrome = !!ports.inChrome?.(asked);
  const toolAvailability: ToolAvailability = {
    // What research has read is what it is written from.
    webSearch: settings.webSearch && looksUp && !research,
    hasProject: toSearch.length > 0,
    pages: pdfs.length > 0,
    memory: memoryTool,
    hasSkills: skills.length > 0,
    github: settings.github,
    hasFiles: !!stores,
    buildMode,
    codeExecution: python,
    hasFoldedContext: foldedContext,
    // Three parallel model runs is the most expensive thing one call can do, so
    // it is offered only where a dollar ceiling and its meter are already shown.
    // For a page or two there is nothing to share out.
    subagents: steps && looksUp && (ports.subagentsAllowed?.() ?? true),
    atlasTools: settings.atlasTools && (!buildMode || aboutAi),
    plan: input.planFirst,
    // Whoever pays for a model gets one that can tell when to look.
    browser: files.files.some((f) => isExecutable(fileKind(f.path).kind)) && (wantsLook(asked) || (!!model && intrinsicAccess(model) !== "free")) || inChrome,
  };

  // The interpreter's download happens on first use, not here.
  const exec = toolAvailability.codeExecution ? await ports.pythonFor(conversationId) : undefined;
  // It is as good as certain to be used, and loads while the model thinks.
  if (exec && forPython) exec.warm?.();
  // Derived from the registry, never restated: a hand-kept list of which
  // switches imply tools had already drifted from what the registry offers.
  // Asking the person and the checklist ride along with a turn that is already
  // using tools: one with every switch off stays tool-free, which is what a
  // model without tool support needs.
  const usesTools = !input.plain && (toolDefsFor(toolAvailability).length > 0 || connectorToolDefs(input.connectors).length > 0);
  if (usesTools) {
    // To make something it has to decide, not ask, unless nobody said what.
    toolAvailability.askUser = !buildMode || !!input.planFirst || leavesOpen(asked);
    toolAvailability.todos = steps;
  }
  const offeredDefs = input.plain ? [] : [...toolDefsFor(toolAvailability), ...connectorToolDefs(input.connectors)];
  // The learned state only picks which protocol to try first; the router
  // carries tools through the prompt for a route that refuses them natively.
  const toolProtocol = toolProtocolFor(
    toolSupportFor(
      model,
      input.toolSupport.negatives,
      input.now,
      input.toolSupport.viaText,
    ),
  );
  // Connector names are left out: `connectorsIndex` already names them.
  const indexOf = (helps: (name: string) => boolean) =>
    toolIndexBlock(offeredDefs.map((d) => d.function.name).filter((n) => !isMcpToolName(n) && (hasFiles || n !== "workspace") && helps(n)));
  // Riders go on the system prompt, not into the thread: they are machinery.
  const instructions = (...blocks: string[]) => blocks.filter(Boolean).join("\n\n");
  // Beside the prompt's own budget: it was dropped whole there when it did not fit.
  const projectText = [described?.files, long.block].filter(Boolean).join("\n\n");
  const system = instructions(buildSystemPrompt(context), projectText, indexOf((n) => n !== PLAN_TOOL), recalled.block, input.page ?? "", research ? writeUp(research.questions) : "", inChrome ? CHROME_NOTE : "", input.voice ? VOICE_PROMPT : "", answerIn(query));
  const planning = input.planFirst
    ? instructions(
        buildSystemPrompt({ ...context, planning: true, buildMode: false, steps: false, files: false }),
        projectText,
        indexOf(helpsPlanning),
        recalled.block,
        input.page ?? "",
        PLAN_FIRST_NOTE,
        answerIn(query),
      )
    : undefined;
  const routerMessages = buildRequest(history, modelId, {
    system,
    searchSources: searched,
    cite: (s) => cited.number(s),
    python: !!exec,
    pages,
  });
  if (input.followUp) routerMessages.push({ role: "user", content: input.followUp });

  // The clock follows the model: a 550B model can need nine minutes for one
  // long answer.
  const budget = new BuildBudget(
    limitsFor(buildMode, { maxMs: maxMsFor(model, limitsFor(buildMode)) }),
  );

  const effort = settings.reasoningEffort === "off" ? undefined : settings.reasoningEffort;
  // Nothing to make, to read or to look up: it is answered at once.
  const quick =
    !effort && !buildMode && !hasFiles && !input.planFirst && !input.followUp && !input.page && !research && !searched?.length && !forPython && !memoryTool && !inChrome &&
    !lastUser?.attachments?.length && !toSearch.length && !pages.length && !input.connectors.length && isQuick(asked, input.path.slice(-4, -1).map((m) => m.content));
  return {
    history,
    lastUser,
    used: usedOf({
      memories,
      project: project && (project.instructions.trim() || project.notes.length) ? { id: project.id, name: project.name, instructions: !!project.instructions.trim(), notes: [...project.notes] } : undefined,
      files: [...long.given, ...(described?.given ?? [])],
      skills: python ? recipes.map((s) => s.name) : [],
    }),
    cited,
    foldedContext,
    buildMode,
    hasFiles,
    attached: attachedTo(input.path),
    atHand,
    projectTexts: toSearch,
    pageOf: pdfs.length
      ? async (file, page) => {
          const pdf = pdfs.find((p) => p.name.toLowerCase() === file.toLowerCase()) ?? (pdfs.length === 1 ? pdfs[0] : undefined);
          return pdf && (await ports.pagePictures!(pdf, [page]).catch(() => []))[0]?.dataUrl;
        }
      : undefined,
    projectFiles: ofProject,
    left: input.left,
    stores,
    system,
    planning,
    routerMessages,
    toolAvailability,
    offeredDefs,
    toolProtocol,
    reasoningEffort: effort,
    thinkingTokens: quick ? THINKING.none : thinkingTokens(buildMode ? "building" : "answering", effort),
    budget,
    exec,
  };
}
