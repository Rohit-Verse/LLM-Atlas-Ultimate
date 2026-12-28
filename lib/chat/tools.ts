"use client";

import { z } from "zod";
import type { ToolDef } from "@/lib/router";
import type { AnswerCard } from "./blocks";
import type { TodoItem, WebSource } from "./types";
import { formatPastChats, pastChatSource, searchPastChats } from "./chat-index";
import { formatRecall, recallContext } from "./recall";
import {
  allowSubagentCall,
  isSubagentWorkspaceCommand,
  MAX_AGENTS,
  type SubagentTask,
  type SubagentTurnState,
} from "./subagent";
import type { Embedder } from "./embed";
import { MEMORY_ROOT, memoryCommandSchema, runMemoryCommand } from "./memory-fs";
import { memoryFsStore } from "./memory-repo";
import { renderSkill } from "@/lib/skills/disclosure";
import { getSkill, listEnabledSkills } from "@/lib/skills/registry";
import type { Skill } from "@/lib/skills/parse";
import { isMcpToolName } from "@/lib/mcp/protocol";
import { runFsCommand, type FsStore } from "./fs-commands";
import { WORKSPACE_LIMITS, workspaceChangeSchema, workspaceCommandSchema } from "./workspace/fs";
import { tasksFrom } from "./workspace/tasks";
import type { WorkspaceTask } from "./workspace/types";
import { formatPassages } from "@/lib/projects/knowledge";
import { searchFiles } from "@/lib/projects/search";
import type { ExecFile, ExecRuntime } from "./exec/runtime";
import { checkedNote, checkMade, DOCUMENT } from "./files/check";
import { atHandList, type FileAtHand } from "./files/at-hand";

import type { AgentBrowser } from "@/lib/browser/agent";
import { BROWSER_TOOLS, isBrowserTool } from "@/lib/browser/tools";
import { ATLAS_TOOLS, type AtlasToolPorts } from "@/lib/tools/atlas";

/**
 * Tool registry for Atlas Chat.
 *
 * Until now the router supported tools end to end but the chat client never sent
 * a `tools` key, so the tool-call UI rendered results it could never receive.
 * This closes that, and is the prerequisite for memory (P4), skills (P5), MCP
 * (P6) and research (P7), all of which are tool-driven.
 *
 * Design follows spec §6:
 *  - Unambiguous names (`search_query`, not `q`) so the model doesn't guess.
 *  - Strict schemas, Zod-validated on the way IN — a model will eventually send
 *    a malformed argument, and that must be a tool error the model can recover
 *    from, not an exception that kills the turn.
 *  - Small and composable; each does one thing.
 *
 * JSON Schema is derived from the Zod schema via Zod 4's native
 * `z.toJSONSchema()`, so the wire contract and the validator cannot drift apart.
 */

/** Said with a result that came with a card, or the model writes the same list out again under it. */
const ON_SCREEN =
  "(The person already sees this as a card. Do not repeat it as a list or a table. Say in a few sentences what it means for their question.)";

/** Said with a file that was written, or the model prints all of it again in its answer. */
const BESIDE_CHAT = "(The person already sees this file beside the chat. Do not print its code again.)";

/** What a tool hands back to the model, plus anything the UI should show. */
export interface ToolResult {
  /** Serialized and returned to the model as the tool message content. */
  content: string;
  /** Surfaced as citations on the assistant turn, when the tool produced any. */
  sources?: WebSource[];
  /** True when the tool failed; the model is told, and can try something else. */
  isError?: boolean;
  /** Said to the model with the result, and left out of the step on screen. */
  note?: string;
  /** What it found, as a live card in the reply. The model never sees it. */
  card?: AnswerCard;
  /** What the model is to look at. It gets them after the results of the round. */
  images?: { label: string; url: string }[];
  /** One or two words about the outcome, for the step in the reply. */
  display?: string;
}

/** Ambient values a tool may read. Kept explicit so tools stay testable. */
export interface ToolContext {
  signal?: AbortSignal;
  /**
   * One web search against the backend the user configured.
   *
   * Injected as a function rather than as a key, for two reasons. The key is a
   * secret this module has no business holding, and the host already owns a
   * correct caller — the pre-search path — so duplicating the fetch here is how
   * the two drifted apart in the first place: the tool posted to `/api/v1/search`
   * with no `x-search-key` and no `provider`, so a user who had configured Brave,
   * Tavily or Exa silently got the keyless DuckDuckGo scrape inside the loop.
   *
   * `error` is relayed to the model verbatim. The route always answers 200 with
   * `{ sources: [] }` so a failed search cannot kill a turn, which means a
   * rejected key is indistinguishable from "nothing matched" unless the reason
   * travels with it — and a model told "no results" will obey that and burn
   * rounds rephrasing a query that was never the problem.
   */
  search?: (query: string, count: number) => Promise<{ sources: WebSource[]; error?: string; note?: string }>;
  /**
   * The number a source has in this turn, the same whichever tool found it.
   * Absent where an answer shows no numbered sources, as in Code: nothing is
   * numbered then, and the model gives links.
   */
  cite?: (source: WebSource) => number;
  /** What is looked up goes into something that is being made, so nothing of it is put on screen. */
  noCards?: boolean;
  /** What the search for documents looks through: long attached files, and those of the project. */
  projectFiles?: { name: string; text: string }[];
  /** A page of an attached PDF as a picture. Absent when the model cannot see one. */
  pageOf?: (file: string, page: number) => Promise<string | undefined>;
  /** The conversation in progress, excluded from past-chat search results. */
  conversationId?: string;
  /** Embedder for past-chat search. Injected so the tool stays testable. */
  embed?: Embedder;
  /** Storage for the /memories filesystem. Defaults to the IndexedDB store. */
  memoryStore?: ReturnType<typeof memoryFsStore>;
  /**
   * Tool names the currently-loaded skill permits. `undefined` means no
   * restriction; an EMPTY ARRAY means no tools at all, which is a distinct and
   * meaningful thing for a skill to declare.
   */
  allowedTools?: string[];
  /** Called when a skill is loaded, so the caller can apply its restriction. */
  onSkillLoaded?: (skill: Skill) => void;
  /** Skill lookups, injectable so the tool is testable without IndexedDB. */
  skills?: {
    list: () => Promise<Skill[]>;
    get: (id: string) => Promise<Skill | undefined>;
  };
  /**
   * GitHub token, forwarded once per call to `/api/v1/github`. Absent is a valid
   * state — public repositories read fine without one — so its absence must not
   * disable the tool, only limit what it can reach.
   */
  githubToken?: string;
  /**
   * How to run a connector (MCP) tool, including its approval gate. Absent means
   * connectors are unavailable this turn, and any `mcp__` call is refused rather
   * than falling through to "unknown tool".
   */
  runMcpTool?: (name: string, rawArguments: string) => Promise<ToolResult>;
  /**
   * The files of this conversation, already bound to it. Absent means there are
   * none to reach, and the `workspace` tool refuses rather than silently
   * writing somewhere else.
   */
  workspace?: FsStore;
  /** The files it does not have; see `files/at-hand.ts`. Read at call time, since a script may have made one since. */
  filesBeside?: () => readonly FileAtHand[];
  /** Where a build's checklist is kept, so it outlives the messages. Absent: it belongs to the reply alone. */
  tasks?: {
    conversationId: string;
    replace: (tasks: WorkspaceTask[]) => Promise<void>;
  };
  /**
   * Called after a file changed. The screen reads from storage rather than from
   * the transcript, where a `str_replace` never appears as text, so without
   * this it would not know.
   */
  onWorkspaceChanged?: () => void;
  /**
   * The code sandbox for this turn. Absent means `run_python` refuses rather
   * than pretending to have run — see `lib/chat/exec/runtime.ts`.
   */
  exec?: ExecRuntime;
  /**
   * What to place in the interpreter's working directory before a run.
   *
   * A function rather than a value so the mount is read at call time: a build
   * that wrote three files in the previous round should see them.
   */
  execMount?: () => Promise<ExecFile[]>;
  /**
   * Save a file the sandbox produced. Absent means the run still happens and its
   * output is still returned — the model is simply told there is nowhere to put
   * the file, rather than a `.xlsx` being generated and silently discarded.
   */
  onExecFile?: (file: ExecFile) => Promise<void>;
  /**
   * Output as it is produced, for the live terminal in the run panel.
   *
   * Only tools that stream anything call it. A long analysis is exactly where a
   * block of text appearing after the fact is the wrong shape.
   */
  onToolProgress?: (chunk: string) => void;
  /**
   * Run a read-only fan-out. Absent means sub-agents are unavailable this turn.
   *
   * A port rather than an import, for the same reason `search` is one: running a
   * nested model turn needs the route, the key and the budget, none of which
   * this module has any business holding.
   */
  spawnSubagents?: (tasks: SubagentTask[]) => Promise<ToolResult>;
  /**
   * The parent turn's fan-out count, **mutated in place**.
   *
   * On the context rather than in the tool because it must outlive one call:
   * the schema's `.max(3)` bounds a single call and cannot stop three sequential
   * ones, which is the same money by another route.
   */
  subagentTurn?: SubagentTurnState;
  /** Parent budget still unspent, in USD. A fan-out is refused below the floor. */
  subagentHeadroomUsd?: number;
  /**
   * This context belongs to a read-only sub-agent.
   *
   * Most of the read-only guarantee is by omission: a sub-agent's context
   * simply has no exec runtime and no memory store. `workspace` is the exception, because reading the build is most of what an investigation
   * does, so the one tool that can both read and write needs a flag.
   */
  readOnly?: boolean;
  /**
   * Ports for the Atlas module tools (catalog, graph, cost, news).
   *
   * One field rather than four, because they are one capability from the user's
   * side - "the agent can use Atlas" - and because every one of them is a pure
   * read over data the browser already holds, so they share a lifetime and a
   * failure mode. Absent means the Atlas tools are unavailable this turn.
   */
  atlas?: AtlasToolPorts;
  /**
   * Read one web page as markdown, through the server's guarded fetch route.
   * Absent means `web_fetch` refuses. A port for the same reason `search` is
   * one: the host owns the route and any headers it needs.
   */
  fetchPage?: (url: string) => Promise<FetchedPage | { error: string }>;
  /**
   * Put a question to the user and wait for the answer. Absent means there is
   * nobody to ask (a sub-agent), and `ask_user` tells the model to decide.
   */
  askUser?: (q: { question: string; options?: string[] }) => Promise<string>;
  /** The model rewrote its checklist; the host shows it in the reply. */
  onTodos?: (todos: TodoItem[]) => void;
  /** The browser Atlas uses itself. Absent where there is nothing to open. */
  browser?: AgentBrowser;
  /** Put a plan to the user and wait. Only in a turn that plans first. */
  proposePlan?: (plan: string) => Promise<ToolResult>;
}

/** What the fetch route returns for a readable page. */
export interface FetchedPage {
  url: string;
  title: string;
  content: string;
  contentType?: string;
  truncated?: boolean;
}

/**
 * The one tool a skill can never restrict away.
 *
 * Without this, a skill declaring `allowed-tools: []` would lock the model out
 * of loading any *other* skill for the rest of the turn, including one the user
 * then asks for by name.
 */
const ALWAYS_ALLOWED = "skill";

interface ChatTool<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** What the model is told, for one that understands more than that. */
  offered?: z.ZodType;
  execute: (input: z.output<S>, ctx: ToolContext) => Promise<ToolResult>;
}

function defineTool<S extends z.ZodType>(t: ChatTool<S>): ChatTool<S> {
  return t;
}

/** The number to cite a source by, in front of it. */
const mark = (ctx: ToolContext, source: WebSource): string => (ctx.cite ? `[${ctx.cite(source)}] ` : "");

// ── web_search ──────────────────────────────────────────────────────────────

const webSearch = defineTool({
  name: "web_search",
  description:
    "Search the public web for current information. Use when the answer depends on " +
    "recent events, live data, or facts you are unsure about. Returns titles, URLs " +
    "and snippets. Cite what you use by the number it comes with, like [3], or by a link " +
    "when it has none.",
  schema: z.object({
    search_query: z.string().min(1).max(400).describe("The search query, in plain language."),
    max_results: z
      .number()
      .int()
      .min(1)
      .max(8)
      .default(5)
      .describe("How many results to return. Keep small unless breadth is needed."),
  }),
  async execute({ search_query, max_results }, ctx) {
    if (!ctx.search) {
      return {
        content: "Web search is unavailable this turn. Answer from what you already know.",
        isError: true,
      };
    }
    const { sources: found, error, note } = await ctx.search(search_query, max_results);
    const sources = found.slice(0, max_results);
    // A backend error is reported as an error, not as an empty result set. The
    // difference matters to the model: "no results" invites a rephrase, whereas
    // "Brave needs an API key" is not something a better query can fix, and
    // rephrasing against it is exactly how a turn spends its whole round budget.
    if (error && sources.length === 0) {
      return { content: `Search unavailable: ${error}`, isError: true };
    }
    if (sources.length === 0) {
      return { content: "No results found. Try a different phrasing." };
    }
    const content = sources.map((s) => `${mark(ctx, s)}${s.title}\n${s.url}\n${s.snippet}`).join("\n\n");
    return { content: note ? `Note: ${note} Say in your answer what could not be checked for that reason.\n\n${content}` : content, sources };
  },
});

// ── The files of a project ──────────────────────────────────────────────────

/** As much of a file as one look at it gives. */
const MOST_LINES = 400;
const MOST_READ = 24_000;

const noSuchFile = (name: string, ctx: ToolContext): string =>
  `No file named "${name}". There is: ${(ctx.projectFiles ?? []).slice(0, 40).map((f) => f.name).join(", ")}`;

const searchProjectFiles = defineTool({
  name: "search_documents",
  description:
    "Search the long files the person attached, and those of the project, for the passages about something. " +
    "Returns them with the file and the page or lines they are from. Search for the words the file " +
    "would use; when one search does not find it, try others before you say it is not there.",
  schema: z.object({
    search_query: z.string().min(1).describe("The words to look for, such as a name, a term or a question."),
    file_name: z.string().optional().describe("Look in this file only."),
  }),
  async execute({ search_query, file_name }, ctx) {
    const files = (ctx.projectFiles ?? []).filter((f) => !file_name || f.name.toLowerCase() === file_name.toLowerCase());
    if (!files.length) return { content: file_name ? noSuchFile(file_name, ctx) : "There are no files to search.", isError: true };
    const found = searchFiles(files, search_query, 8);
    if (!found.length) return { content: "Nothing in the files has these words. Try others, or a shorter search.", display: "nothing" };
    return { content: formatPassages(found), display: `${found.length} ${found.length === 1 ? "passage" : "passages"}` };
  },
});

const readProjectFile = defineTool({
  name: "read_document",
  description:
    `Read one of the files that search_documents searches, up to ${MOST_LINES} lines at a time. Find the place ` +
    "with search_documents and start there with from_line.",
  schema: z.object({
    file_name: z.string().min(1).describe("Its name, as it is listed."),
    from_line: z.number().int().min(1).optional().describe("Start at this line. The first one when it is left out."),
  }),
  async execute({ file_name, from_line = 1 }, ctx) {
    const files = ctx.projectFiles ?? [];
    if (files.length === 0) {
      return { content: "There is no such file here.", isError: true };
    }
    const hit =
      files.find((f) => f.name === file_name) ??
      files.find((f) => f.name.toLowerCase() === file_name.toLowerCase());
    if (!hit) {
      return { content: noSuchFile(file_name, ctx), isError: true };
    }
    const lines = hit.text.split("\n");
    if (from_line > lines.length) return { content: `${hit.name} has only ${lines.length} lines.`, isError: true };
    let to = from_line - 1;
    let size = 0;
    while (to < lines.length && to < from_line - 1 + MOST_LINES && (size += lines[to].length + 1) <= MOST_READ) to++;
    // One line longer than all that may be read at once.
    if (to === from_line - 1) return { content: `${lines[to].slice(0, MOST_READ)}\n(Line ${from_line} goes on. Use search_documents for the rest of it.)` };
    const part = lines.slice(from_line - 1, to).join("\n");
    if (from_line === 1 && to === lines.length) return { content: part };
    return { content: `Lines ${from_line} to ${to} of ${lines.length} in ${hit.name}:\n${part}${to < lines.length ? `\n(It goes on: from_line ${to + 1}.)` : ""}` };
  },
});

const lookAtPage = defineTool({
  name: "look_at_page",
  description:
    "See a page of an attached PDF as it looks. For what its text does not say: a chart, a table that came out " +
    "jumbled, a drawing, a scan, a signature. One page at a time.",
  schema: z.object({
    file_name: z.string().min(1).describe("Its name, as it is listed."),
    page: z.number().int().min(1).describe("The number of the page, from 1."),
  }),
  async execute({ file_name, page }, ctx) {
    const seen = await ctx.pageOf?.(file_name, page);
    if (!seen) return { content: `There is no page ${page} to look at in "${file_name}".`, isError: true };
    return { content: `Page ${page} of ${file_name} is in the picture that follows.`, display: `page ${page}`, images: [{ label: `Page ${page} of ${file_name}`, url: seen }] };
  },
});

// ── memory ──────────────────────────────────────────────────────────────────

const memory = defineTool({
  name: "memory",
  description:
    `What you remember about the person from chat to chat: small files under ${MEMORY_ROOT}. ` +
    "Save something only when they ask you to remember it, or when they tell you a lasting " +
    "fact about themselves or their work that later chats need. Never save what you made, " +
    "found or did here: the chat keeps that by itself. `view` without a path lists what is " +
    "there; `view` a file before you change it. Six commands: view, create, str_replace, " +
    "insert, delete, rename.",
  schema: memoryCommandSchema,
  async execute(input, ctx) {
    const store = ctx.memoryStore ?? memoryFsStore();
    const done = await runMemoryCommand(input, store);
    if (done.isError || input.command === "view") return done;
    return { ...done, content: `${done.content} The person never sees these files, so speak of what you remember, not of a file.` };
  },
});

// ── search_past_chats ───────────────────────────────────────────────────────

const searchPastChatsTool = defineTool({
  name: "search_past_chats",
  description:
    "Search the user's earlier conversations with you. Use when they refer to something " +
    "discussed before — \"what did we decide about X\", \"remind me what I said\". Returns " +
    "numbered excerpts with the conversation each came from; cite the one you use by its " +
    "number, and say plainly if nothing matched.",
  schema: z.object({
    search_query: z
      .string()
      .min(1)
      .max(400)
      .describe("What to look for, in the words the user is likely to have used."),
    max_results: z.number().int().min(1).max(8).default(5),
  }),
  async execute({ search_query, max_results }, ctx) {
    if (!ctx.embed) {
      return { content: "Past-chat search is unavailable in this session.", isError: true };
    }
    const hits = await searchPastChats(search_query, ctx.embed, {
      excludeConversationId: ctx.conversationId,
      k: max_results,
    });
    // Not an error when empty: "nothing matched" is a real, useful answer, and
    // flagging it as a failure invites the model to retry the same search.
    return {
      content: formatPastChats(hits, ctx.cite),
      ...(ctx.cite && hits.length ? { sources: hits.map(pastChatSource) } : {}),
    };
  },
});

// ── recall_context ──────────────────────────────────────────────────────────

const recallContextTool = defineTool({
  name: "recall_context",
  description:
    "Read back the exact wording of earlier turns in THIS conversation that were folded " +
    "out of your context to save room. Use it whenever you need a detail the summary above " +
    "does not spell out — a name, a path, a number, a version, or what the user actually " +
    "asked for. Prefer calling this over reconstructing from the summary: the summary is " +
    "lossy and you cannot tell which parts it dropped. Returns verbatim excerpts with the " +
    "turn each came from. This is the current conversation, not a past one — never describe " +
    "a result as something from an earlier chat.",
  schema: z.object({
    search_query: z
      .string()
      .min(1)
      .max(400)
      .describe("What to look for, in the words it was likely said with at the time."),
    max_results: z.number().int().min(1).max(6).default(4),
  }),
  async execute({ search_query, max_results }, ctx) {
    if (!ctx.embed || !ctx.conversationId) {
      return { content: "Recall is unavailable in this session.", isError: true };
    }
    const hits = await recallContext(ctx.conversationId, search_query, ctx.embed, {
      k: max_results,
    });
    // Empty is a real answer, not a failure: flagged as an error, the model
    // retries the same query instead of telling the user it does not know.
    return { content: formatRecall(hits) };
  },
});

// ── spawn_subagents ─────────────────────────────────────────────────────────

const spawnSubagents = defineTool({
  name: "spawn_subagents",
  description:
    "Run up to 3 read-only investigations IN PARALLEL and get their findings back. Use when " +
    "a build needs several independent questions answered before you can proceed — comparing " +
    "approaches, checking three parts of a codebase, gathering facts from different sources. " +
    "Declare every task in ONE call; you only get one call per turn. Sub-agents CANNOT write " +
    "files, edit the artifact, update the plan, save memories or run code — they report, and " +
    "you act. Do not use this for something you can answer in a single search.",
  schema: z.object({
    tasks: z
      .array(
        z.object({
          title: z
            .string()
            .min(1)
            .max(60)
            .describe("Short label for this investigation, shown to the user."),
          instruction: z
            .string()
            .min(1)
            .max(1_500)
            .describe("The one question this sub-agent is to answer, stated in full."),
        }),
      )
      .min(1)
      .max(MAX_AGENTS)
      .describe("Every task in the fan-out. They run at the same time, so keep them independent."),
  }),
  async execute({ tasks }, ctx) {
    if (!ctx.spawnSubagents || !ctx.subagentTurn) {
      return { content: "Sub-agents are unavailable in this turn.", isError: true };
    }
    const verdict = allowSubagentCall(
      ctx.subagentTurn,
      tasks.length,
      ctx.subagentHeadroomUsd ?? Infinity,
    );
    if (!verdict.ok) return { content: verdict.refusal, isError: true };

    // Counted BEFORE the run, and on the shared turn object: a fan-out that
    // fails or is stopped still used its one call. Counting on the way out would
    // let a stopped batch be retried until the money ran out.
    ctx.subagentTurn.calls += 1;
    ctx.subagentTurn.agents += tasks.length;

    return ctx.spawnSubagents(tasks);
  },
});

// ── skill ───────────────────────────────────────────────────────────────────

const skill = defineTool({
  name: "skill",
  description:
    "Load a skill's full instructions. The system prompt lists each skill's id and what it is " +
    "for. Call this once with the id before you start a task that matches one, then follow it.",
  schema: z.object({ skill_id: z.string().max(64).optional() }),
  // Only by id: the list is in the prompt already.
  offered: z.object({ skill_id: z.string().max(64).describe("Id of the skill, exactly as listed.") }),
  async execute({ skill_id }, ctx) {
    const source = ctx.skills ?? { list: listEnabledSkills, get: getSkill };
    if (!skill_id) {
      const all = await source.list();
      if (all.length === 0) return { content: "No skills are installed." };
      return { content: all.map((s) => `${s.id}: ${s.name} — ${s.description}`).join("\n") };
    }
    const all = await source.list();
    const byId = await source.get(skill_id);
    // A message says which one by its name, and that is what a small model passes on.
    const found = byId?.enabled ? byId : all.find((s) => s.name.toLowerCase() === skill_id.trim().toLowerCase());
    if (!found) {
      return {
        content:
          `No enabled skill with id "${skill_id}".` +
          (all.length ? ` Available: ${all.map((s) => s.id).join(", ")}` : ""),
        isError: true,
      };
    }
    // Signalled to the caller BEFORE returning, so the restriction is already in
    // force for any tool the model calls in reaction to what it just read.
    ctx.onSkillLoaded?.(found);
    return { content: renderSkill(found) };
  },
});

// ── github ──────────────────────────────────────────────────────────────────

/** Entries shown for one `list`. Enough to orient in a repo, not a whole tree. */
const MAX_LISTED_ENTRIES = 80;

const github = defineTool({
  name: "github",
  description:
    "Read a GitHub repository. `list` shows the files in a directory, `read` returns one " +
    "file's text. Use it when the user names a repository or asks what some project's code " +
    "does. Start with `list` at the root unless you already know the exact path. " +
    "READ-ONLY: this cannot commit, push, open a pull request or change anything.",
  // One flat object with a `command` enum, not a discriminated union: a union
  // renders as a top-level `anyOf` in JSON Schema, which OpenAI-style function
  // calling rejects. Same shape, and same reason, as the `memory` tool.
  schema: z.object({
    command: z.enum(["list", "read"]).describe("`list` a directory, or `read` one file."),
    repo: z
      .string()
      .min(1)
      .max(200)
      .describe('The repository as "owner/repo", or a github.com URL.'),
    path: z
      .string()
      .max(400)
      .default("")
      .describe("Path inside the repository. Empty lists the repository root."),
    ref: z
      .string()
      .max(255)
      .optional()
      .describe("Branch, tag or commit SHA. Omit for the default branch."),
  }),
  async execute({ command, repo, path, ref }, ctx) {
    if (command === "read" && !path.trim()) {
      return { content: "`read` needs a path. Use `list` to see what is there.", isError: true };
    }
    const res = await fetch("/api/v1/github", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // BYOK (§1.3): held in this browser, forwarded once, never stored.
        ...(ctx.githubToken ? { "x-github-token": ctx.githubToken } : {}),
      },
      body: JSON.stringify({ repo, path, ...(ref ? { ref } : {}) }),
      signal: ctx.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      error?: string;
      entries?: { path: string; type: "file" | "dir"; size?: number }[];
      file?: { path: string; text: string; truncated: boolean };
    } | null;
    if (!data) return { content: "GitHub returned an unreadable response.", isError: true };
    // The route already turns every GitHub failure into a sentence the model can
    // act on ("may be private — connect a token"), so it is relayed as-is rather
    // than replaced with a status code.
    if (data.error) return { content: data.error, isError: true };

    if (data.entries) {
      if (data.entries.length === 0) {
        return { content: `"${path || "/"}" is empty.` };
      }
      const shown = data.entries.slice(0, MAX_LISTED_ENTRIES);
      const lines = shown.map((e) =>
        e.type === "dir" ? `dir   ${e.path}/` : `file  ${e.path}${e.size ? ` (${e.size} B)` : ""}`,
      );
      if (data.entries.length > shown.length) {
        lines.push(`… ${data.entries.length - shown.length} more entries not shown`);
      }
      // A `read` that landed on a directory is answered rather than refused: the
      // listing is what the model needed to pick the right path anyway.
      const prefix = command === "read" ? `"${path}" is a directory. Its contents:\n` : "";
      return { content: prefix + lines.join("\n") };
    }

    if (data.file) {
      return { content: data.file.text };
    }
    return { content: "GitHub returned nothing for that path.", isError: true };
  },
});

// ── workspace ───────────────────────────────────────────────────────────────

const workspace = defineTool({
  name: "workspace",
  description:
    "The files of this chat: pages, styles, scripts, components, reports. The person sees them " +
    "beside the conversation, and they stay when earlier messages are no longer visible to you. " +
    "Five commands: view, str_replace, insert, delete, rename. Name a file by its path, such as " +
    "`index.html` or `src/App.jsx`; `view` without a path lists them all. To change part of a file " +
    "use `str_replace` and send only that part; several changes to one file go in one call, as " +
    "`edits`. A new file, or one written anew from start to end, is not made here: write it in " +
    "your reply, as a fenced code block with its path.",
  schema: workspaceCommandSchema,
  offered: workspaceChangeSchema,
  async execute(input, ctx) {
    if (!ctx.workspace) {
      return {
        content: "There are no files to work with in this context.",
        isError: true,
      };
    }
    // Enforced here rather than by handing sub-agents a crippled store, because
    // this is the one place that knows a command's intent. `view` is the whole
    // read-only surface of this tool; everything else mutates the one workspace
    // that three parallel agents would be writing to at once.
    if (ctx.readOnly && !isSubagentWorkspaceCommand(input.command)) {
      return {
        content:
          `Sub-agents are read-only: \`${input.command}\` is not allowed. ` +
          `Report what needs to change and the parent agent will write it.`,
        isError: true,
      };
    }
    const result = await runFsCommand(input, ctx.workspace, { ...WORKSPACE_LIMITS, beside: atHandList(ctx.filesBeside?.() ?? []) });
    // The panel reads from storage, not from the transcript, so it has to be
    // told that storage changed. Only on a successful write: a rejected path
    // must not cause a re-render that suggests something happened.
    if (result.isError || input.command === "view") return result;
    ctx.onWorkspaceChanged?.();
    return input.command === "delete" || input.command === "rename" ? result : { ...result, note: BESIDE_CHAT };
  },
});

// ── web_fetch ───────────────────────────────────────────────────────────────

const webFetch = defineTool({
  name: "web_fetch",
  description:
    "Read one web page as markdown. Use when you have a specific URL — from the user, " +
    "or from a search result whose snippet is not enough. Long pages come in parts: " +
    "call again with `start_index` set to where the last part ended. Cite the page by its " +
    "number, or by a link when it has none.",
  schema: z.object({
    url: z.string().min(1).max(2000).describe("The full http(s) URL of the page."),
    start_index: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe("Character offset to start from, for reading a long page in parts."),
    max_chars: z
      .number()
      .int()
      .min(1000)
      .max(40000)
      .default(15000)
      .describe("How much of the page to return in this call."),
  }),
  async execute({ url, start_index, max_chars }, ctx) {
    if (!ctx.fetchPage) {
      return { content: "Reading web pages is unavailable this turn.", isError: true };
    }
    const page = await ctx.fetchPage(url);
    if ("error" in page) return { content: `Could not read ${url}: ${page.error}`, isError: true };
    const total = page.content.length;
    if (total === 0) return { content: `${page.url} returned no readable text.` };
    if (start_index >= total) {
      return {
        content: `The page is ${total} characters long; start_index ${start_index} is past the end.`,
        isError: true,
      };
    }
    const end = Math.min(total, start_index + max_chars);
    const source = { title: page.title || page.url, url: page.url, snippet: page.content.slice(0, 200) };
    const header =
      `${page.title ? `# ${page.title}\n` : ""}Source: ${mark(ctx, source)}${page.url}\n` +
      `Characters ${start_index}–${end} of ${total}` +
      (end < total ? ` (more remains: call again with start_index ${end})` : "") +
      (page.truncated ? " — the page was larger than the 3 MB read limit" : "") +
      "\n\n";
    return {
      content: header + page.content.slice(start_index, end),
      sources: [source],
    };
  },
});

// ── ask_user ────────────────────────────────────────────────────────────────

const askUser = defineTool({
  name: "ask_user",
  description:
    "Ask the user a question and wait for the answer. Use only when you cannot continue " +
    "sensibly without their choice — an ambiguous request with materially different " +
    "outcomes, or a preference only they know. Offer 2–4 short options when the answer is " +
    "one of a few; the user can always type something else. Do not ask what you can find out, " +
    "and do not ask about looks, such as a theme, colours or a layout: choose yourself.",
  schema: z.object({
    question: z.string().min(1).max(500).describe("One clear question."),
    options: z
      .array(z.string().min(1).max(80))
      .max(4)
      .optional()
      .describe("Suggested answers, shown as buttons."),
  }),
  async execute({ question, options }, ctx) {
    if (!ctx.askUser) {
      return {
        content:
          "There is no one to ask in this context. Make the most reasonable choice, and say what you assumed.",
        isError: true,
      };
    }
    const answer = (await ctx.askUser({ question, options })).trim();
    if (!answer) {
      return { content: "The user did not answer. Make the most reasonable choice and say so." };
    }
    return { content: `The user answered: ${answer}` };
  },
});

// ── exit_plan_mode ──────────────────────────────────────────────────────────

const exitPlanMode = defineTool({
  name: "exit_plan_mode",
  description:
    "Show the user your finished plan and wait for their decision. Call it once you know enough " +
    "to act. If they approve it, carry the plan out in the same turn; if they want it changed, " +
    "revise it and call this again.",
  schema: z.object({
    plan: z.string().min(1).max(20_000).describe("The whole plan, in markdown."),
  }),
  execute: async ({ plan }, ctx) =>
    ctx.proposePlan ? ctx.proposePlan(plan) : { content: "No plan was asked for. Go ahead with the work." },
});

// ── todo_write ──────────────────────────────────────────────────────────────

const todoWrite = defineTool({
  name: "todo_write",
  description:
    "Keep a short checklist for a task with several steps, shown to the user as you work. " +
    "Send the WHOLE list every time (it replaces the previous one). Mark exactly one item " +
    "in_progress while you work on it and completed as soon as it is done. Make the last " +
    "update before you write your answer, then give the full answer — the user reads the " +
    "text after your final tool call as the reply. Skip it for simple requests, and for a few " +
    "files that fit in one reply.",
  schema: z.object({
    todos: z
      .array(
        z.object({
          content: z.string().min(1).max(200),
          status: z.enum(["pending", "in_progress", "completed"]),
        }),
      )
      .max(20),
  }),
  async execute({ todos }, ctx) {
    ctx.onTodos?.(todos);
    await ctx.tasks?.replace(tasksFrom(ctx.tasks.conversationId, todos));
    const done = todos.filter((t) => t.status === "completed").length;
    const active = todos.filter((t) => t.status === "in_progress");
    return {
      content:
        `Checklist saved: ${done} of ${todos.length} done.` +
        (active[0] ? ` In progress: ${active[0].content}.` : "") +
        (active.length > 1 ? " Keep only one item in progress at a time." : ""),
    };
  },
});

// ── run_python ──────────────────────────────────────────────────────────────

const runPython = defineTool({
  name: "run_python",
  description:
    "Run Python and get back what it prints, its errors and the files it wrote. Every file of " +
    "this chat, attached or made here, is in the working directory: `open('data.csv')`. What " +
    "you write there is saved for the person to download, Excel, Word, PowerPoint and PDF " +
    "included, and pictures are shown to them. Import what you need, such as pandas, " +
    "matplotlib, openpyxl, docx, pptx, reportlab or pypdf: it is installed by itself. Variables " +
    "stay from one call to the next. There is no network. Use it for anything computed rather " +
    "than recalled and for files that are not text. Never use it to write a page, a script or a " +
    "text: those are written in your reply.",
  schema: z.object({
    code: z.string().min(1).max(40_000),
    install: z.array(z.string().min(1).max(60)).max(8).optional(),
  }),
  // What is imported is installed, so there is nothing to ask for.
  offered: z.object({ code: z.string().describe("The script. Print what you want to see.") }),
  async execute({ code, install }, ctx) {
    // An honest refusal rather than a fabricated result, matching the pattern
    // `MemoryWorkspace.exec` sets in lib/code/workspace.ts. A tool that silently
    // pretends to have run is the one failure mode worse than not having it.
    if (!ctx.exec || ctx.exec.kind === "unavailable") {
      return {
        content:
          "The Python sandbox is not running. Ask the user to turn on Code execution in the " +
          "composer menu, or answer without running code.",
        isError: true,
      };
    }

    const mount = (await ctx.execMount?.()) ?? [];
    const run = await ctx.exec.runPython(code, mount, {
      install,
      onChunk: (text) => ctx.onToolProgress?.(text),
      signal: ctx.signal,
    });

    // Written back before the result is composed, so a script whose output is
    // purely a file still reports something the user can act on.
    const saved: string[] = [];
    const lost: string[] = [];
    const checks: { path: string; says: string; faults: string[] }[] = [];
    if (ctx.onExecFile) {
      for (const made of run.files) {
        // Opened again before anybody else does. With what that put right it is saved.
        const checked = DOCUMENT.test(made.path) ? await checkMade(made) : null;
        if (checked) checks.push({ path: made.path, says: checked.says, faults: checked.faults });
        const f = checked?.file ?? made;
        await ctx.onExecFile(f).then(
          () => saved.push(f.path),
          (e: Error) => lost.push(`${f.path} was not saved: ${e.message}`),
        );
      }
    }

    const parts: string[] = [];
    if (run.installed.length) parts.push(`Installed: ${run.installed.join(", ")}`);
    if (run.output.trim()) parts.push(run.output.trimEnd());
    if (saved.length) parts.push(`Saved: ${saved.join(", ")}`);
    parts.push(...lost);
    if (checks.length) parts.push(checkedNote(checks));
    if (run.files.length && !ctx.onExecFile) {
      parts.push(
        "Files were produced but there is nowhere to save them in this context; print what you need instead.",
      );
    }
    if (run.skippedNote) parts.push(run.skippedNote);

    if (run.error) {
      // The traceback last, so the model reads its own output first and then the
      // failure — the order in which a person debugs.
      parts.push(run.error);
      return { content: parts.join("\n\n") || run.error, isError: true };
    }

    // A script that printed nothing and wrote nothing ran fine and said nothing,
    // which the model must not mistake for a failure.
    return { content: parts.join("\n\n") || "Ran with no output." };
  },
});

// ── registry ────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous schemas
const REGISTRY: ChatTool<any>[] = [
  webSearch,
  webFetch,
  askUser,
  exitPlanMode,
  todoWrite,
  searchProjectFiles,
  readProjectFile,
  lookAtPage,
  workspace,
  memory,
  searchPastChatsTool,
  recallContextTool,
  spawnSubagents,
  skill,
  github,
  runPython,
  // Atlas's own modules. Defined in `lib/tools/atlas/` rather than inline: they
  // are pure functions over the catalog and the graph with no chat state at
  // all, and this file is already the largest in `lib/`.
  ...ATLAS_TOOLS.map((t) =>
    defineTool({
      name: t.name,
      description: t.description,
      schema: t.schema,
      async execute(input, ctx) {
        if (!ctx.atlas) {
          return {
            content: `${t.name} is unavailable this turn. Answer without it, and say so if it mattered.`,
            isError: true,
          };
        }
        const found = await t.run(input, { ...ctx.atlas, cite: ctx.cite });
        if (!found.card || found.isError) return found;
        return ctx.noCards ? { ...found, card: undefined } : { ...found, note: ON_SCREEN };
      },
    }),
  ),
];

REGISTRY.push(
  ...BROWSER_TOOLS.map((t) =>
    defineTool({
      name: t.name,
      description: t.description,
      schema: t.schema,
      offered: t.offered,
      async execute(input, ctx) {
        if (!ctx.browser) return { content: "There is no page to open in this turn. Go by the files.", isError: true };
        return t.run(input, ctx.browser);
      },
    }),
  ),
);

export const TOOL_NAMES = REGISTRY.map((t) => t.name);

/** Which tools the user's current toggles permit this turn. */
export interface ToolAvailability {
  /** The composer's Web toggle. Gates `web_search`. */
  webSearch: boolean;
  /** Whether there are files, attached or of the project, that were not read out. Gates the tools for them. */
  hasProject: boolean;
  /** There is a PDF, and the model sees. Gates `look_at_page`. */
  pages?: boolean;
  /** The Memory toggle. Gates `memory` and `search_past_chats`. */
  memory: boolean;
  /** Whether any enabled skill exists. Gates the `skill` tool. */
  hasSkills: boolean;
  /** The GitHub toggle. Gates the `github` tool. */
  github: boolean;
  /**
   * The conversation has files. Gates `workspace` outside a build: a filesystem
   * with nothing in it only invites a call that can answer "there is nothing".
   */
  hasFiles: boolean;
  /** The turn makes something. Gates `workspace`, which may start out empty then. */
  buildMode: boolean;
  /**
   * The composer's Code execution toggle. Gates `run_python`.
   *
   * Its own switch rather than riding build mode: running code is useful in an
   * ordinary conversation ("what's the compound return on this?") and a build
   * can be a static page that never needs an interpreter. Off by default only
   * because the runtime is a ~10MB download the user should choose to pay for.
   */
  codeExecution: boolean;
  /**
   * Whether this conversation has folded turns that can be recalled. Gates
   * `recall_context`.
   *
   * Same argument as `hasFiles` and `hasSkills`: a tool whose only possible
   * answer is "there is nothing here" costs a round to discover that. It is
   * deliberately **not** gated on the Memory toggle — that switch governs mining
   * other conversations, and reading back the thread you are currently in is not
   * that.
   */
  hasFoldedContext: boolean;
  /**
   * Whether a read-only fan-out may be spawned. Gates `spawn_subagents`.
   *
   * Build mode only. Three parallel model runs is
   * the most expensive thing a single tool call in this app can do, so it is
   * offered only where the user has already opted into a mode that carries a
   * dollar ceiling and shows a meter.
   */
  subagents: boolean;
  /**
   * The Atlas toggle. Gates `atlas_graph`, `atlas_catalog`, `atlas_cost` and
   * `atlas_news`.
   *
   * On its own switch rather than always-on, even though every one of them is
   * free, local and offline: they add four tool definitions to every request,
   * and a model handed a catalog tool will use it - which is right when the
   * question is about models and noise when it is not.
   *
   * Optional, unlike every other field here, and deliberately so: it lands
   * default-off like every other depth item, and requiring it would mean
   * editing three call sites inside a 3,948-line component and two test files
   * to write `false` in each - churn in exchange for nothing. An absent field
   * and an explicit `false` mean the same thing.
   */
  atlasTools?: boolean;
  /** A person is watching who can answer. Gates `ask_user`. */
  askUser?: boolean;
  /** Gates `todo_write`. */
  todos?: boolean;
  /** The turn plans first. Gates `exit_plan_mode`. */
  plan?: boolean;
  /** There is a page to look at, and looking at it helps. Gates the browser. */
  browser?: boolean;
}

/**
 * Wire definitions for the tools available in this turn.
 *
 * Availability is driven by the user's own toggles, not just by what exists.
 * If someone turns Web search off, the model must not be handed a search tool —
 * letting it search anyway would override an explicit choice and make network
 * requests the user declined. Likewise, offering project tools with no project
 * attached only invites a call that can answer "no project is attached".
 *
 * The Memory toggle gates both memory tools. Turning memory off has to mean the
 * model cannot read the user's remembered notes OR mine their past
 * conversations — leaving `search_past_chats` on would let it reconstruct most of
 * what the toggle was supposed to withhold.
 */
export function toolDefsFor(opts: ToolAvailability): ToolDef[] {
  const allowed = REGISTRY.filter((t) => {
    // Reading a page is an outbound request just as a search is, so the same
    // switch governs both.
    if (t.name === "web_search" || t.name === "web_fetch") return opts.webSearch;
    if (t.name === "ask_user") return opts.askUser === true;
    if (t.name === "exit_plan_mode") return opts.plan === true;
    if (t.name === "todo_write") return opts.todos === true;
    if (t.name === "search_documents" || t.name === "read_document") return opts.hasProject;
    if (t.name === "look_at_page") return opts.pages === true;
    if (t.name === "memory" || t.name === "search_past_chats") return opts.memory;
    // Offering `skill` with nothing installed only invites a call that can
    // answer "no skills are installed".
    if (t.name === "skill") return opts.hasSkills;
    // Reaching api.github.com is an outbound request with the user's repository
    // names in it, so it follows the same rule as web search: their toggle
    // decides, not the model's judgement.
    if (t.name === "github") return opts.github;
    // Not under the Memory toggle, deliberately: this reads back the folded part
    // of the conversation the user is looking at, which is not "mining their
    // history" by any reading. Withholding it would leave the model with a lossy
    // summary and no way to check it — which is how confident fabrication starts.
    if (t.name === "recall_context") return opts.hasFoldedContext;
    if (t.name === "spawn_subagents") return opts.subagents;
    if (t.name === "workspace") return opts.buildMode || opts.hasFiles;
    if (t.name === "run_python") return opts.codeExecution;
    if (t.name.startsWith("atlas_")) return opts.atlasTools === true;
    if (isBrowserTool(t.name)) return opts.browser === true;
    return true;
  });
  return allowed.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: z.toJSONSchema(t.offered ?? t.schema, { io: "input" }) as Record<string, unknown>,
    },
  }));
}

/**
 * Run one tool call.
 *
 * Never throws. Every failure path — unknown name, unparseable arguments, schema
 * violation, network error — comes back as `isError` content, because the model
 * can react to that and cannot react to an exception.
 */
export async function executeTool(
  name: string,
  rawArguments: string,
  ctx: ToolContext,
): Promise<ToolResult> {
  // Connector tools are namespaced and handled by the MCP bridge, which owns the
  // approval gate. Checked BEFORE the skill restriction below so the two compose
  // in the right order: a skill can withhold a connector tool, but a skill can
  // never grant one — the user's approval is still required either way.
  if (isMcpToolName(name)) {
    if (ctx.allowedTools && !ctx.allowedTools.includes(name)) {
      return {
        content:
          ctx.allowedTools.length === 0
            ? `The skill you are following permits no tools, including "${name}".`
            : `The skill you are following permits only: ${ctx.allowedTools.join(", ")}.`,
        isError: true,
      };
    }
    if (!ctx.runMcpTool) {
      return {
        content: `Connector tool "${name}" is unavailable — the connector is disabled or was removed.`,
        isError: true,
      };
    }
    return ctx.runMcpTool(name, rawArguments);
  }

  const tool = REGISTRY.find((t) => t.name === name);
  if (!tool) {
    return {
      content: `Unknown tool "${name}". Available: ${TOOL_NAMES.join(", ")}`,
      isError: true,
    };
  }

  // A loaded skill's `allowed-tools` is enforced here rather than by filtering
  // the tool definitions, for two reasons. The definitions were already sent
  // when the turn started, so a mid-turn restriction cannot retract them; and
  // this is the choke point every call passes through, so the restriction holds
  // even if a model calls a tool it was never offered. Checked before parsing
  // arguments, so a forbidden call cannot have side effects on the way to being
  // refused.
  if (ctx.allowedTools && name !== ALWAYS_ALLOWED && !ctx.allowedTools.includes(name)) {
    return {
      content:
        ctx.allowedTools.length === 0
          ? `The skill you are following permits no tools. Answer from the instructions instead of calling "${name}".`
          : `The skill you are following permits only: ${ctx.allowedTools.join(", ")}. "${name}" is not one of them.`,
      isError: true,
    };
  }

  let parsedJson: unknown;
  try {
    // Models sometimes emit "" for a no-argument call.
    parsedJson = rawArguments.trim() ? JSON.parse(rawArguments) : {};
  } catch {
    return {
      content: `Arguments for "${name}" were not valid JSON. Send a JSON object matching the schema.`,
      isError: true,
    };
  }

  const parsed = tool.schema.safeParse(parsedJson);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i: z.core.$ZodIssue) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    return { content: `Invalid arguments for "${name}" — ${issues}`, isError: true };
  }

  try {
    return await tool.execute(parsed.data, ctx);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e; // user stopped the turn
    return { content: `Tool "${name}" failed: ${(e as Error).message}`, isError: true };
  }
}
