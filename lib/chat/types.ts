// UI-side chat types for Atlas Chat. Persisted via lib/chat/repo.ts (Supabase
// when configured, else localStorage). Ids are UUIDs so the same value is valid
// for both drivers.

export type AttachmentKind =
  | "image"
  | "pdf"
  | "docx"
  | "pptx"
  /** Something that is not text, such as an archive or a sound. */
  | "file"
  | "text"
  | "csv"
  | "xlsx"
  | "code";

export interface Attachment {
  id: string;
  name: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  /** Pictures: as they are shown, and sent to a model that can see. */
  dataUrl?: string;
  /** The file itself, for as long as the page that read it is open. */
  file?: Blob;
  /** Where the file is stored (`attachment-files.ts`). Set by the storage. */
  fileRef?: string;
  /** What it says, or the beginning of it. */
  text?: string;
  /** What comes after `text`, such as "36 more pages". */
  more?: string;
  /** Of a PDF: how many pages it has, and which of them are only pictures. */
  pages?: number;
  scans?: number[];
  /** `text` is only the beginning, and the tools for documents have the rest. Only in a request, never kept. */
  searched?: boolean;
  /** No file: what the person pointed at in a pane, "comment" when they wrote something to it. `text` is for the model, as it is. */
  pointed?: "at" | "comment";
  /** Set when parsing failed; text holds the reason. */
  failed?: boolean;
  /**
   * The model produced this, rather than the user attaching it (§P12).
   *
   * Generated images reuse `Attachment` on purpose: persistence, branching,
   * export and the vision round-trip all already understand it, and a parallel
   * `images` field would have to be taught to each of them. The flag exists
   * because the transcript renders the two differently — an attachment is a
   * chip, a generated image is the answer and is shown full size.
   */
  generated?: boolean;
}

import type { MessagePart } from "@/lib/agent-core/types";

export interface StoredToolCall {
  id: string;
  name: string;
  arguments?: string;
  result?: string;
}

/** A web-search result surfaced with a message (citations, §4.6). */
export interface WebSource {
  title: string;
  url: string;
  snippet: string;
}

/** One thing research did: a search, a page it opened, or the look at what is still missing. */
export interface StudyStep {
  kind: "search" | "read" | "check";
  /** The words, or the address. */
  what: string;
  title?: string;
  state: "doing" | "done" | "failed";
  why?: string;
  found?: { title: string; url: string }[];
  /** The questions that are not answered yet. */
  gaps?: string[];
}
/** What research set out to answer, and what it did for that. */
export interface StudyLog {
  questions: string[];
  steps: StudyStep[];
}

/** What a reply had to go by, beside the conversation itself. */
export interface Used {
  /** What Atlas remembers about the person, as far as the question is about it. */
  memories?: string[];
  project?: { id: string; name: string; instructions: boolean; notes: string[] };
  /** The files it was given, with the place where it was not all of one. */
  files?: string[];
  /** Atlas's own way of doing it, such as making an Excel file. */
  skills?: string[];
}

/** What one model of a council said. */
export interface CouncilAnswer {
  model: string;
  text: string;
  state: "writing" | "done" | "failed";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  toolCalls?: StoredToolCall[];
  /**
   * The turn in the order it happened: thinking, text, tool, text.
   *
   * Additive. `content` is still the answer and `reasoning` / `toolCalls` are
   * still written, so everything that reads those keeps working and a store
   * that drops this field loses the ordering, not the message. Read through
   * `partsOf` in `./parts`, which reconstructs it for older messages.
   */
  parts?: MessagePart[];
  /**
   * Set while the reply is being written, and cleared when it finishes.
   *
   * A message is now saved as it streams, so one found with this still set on
   * load was cut off — the tab closed, or the page was reloaded — and should
   * say so rather than pass for a complete answer.
   */
  streamState?: "streaming";
  attachments?: Attachment[];
  /** Web-search results attached to this turn (rendered as a Sources strip). */
  sources?: WebSource[];
  /** Model id used to produce an assistant message. */
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  /**
   * Image-output tokens included in `completionTokens` (§P13). Kept so the cost
   * line can charge them at the model's image rate instead of its text rate.
   */
  imageTokens?: number;
  /** Derived USD cost for this turn (input+output), when tokens are known. */
  costUsd?: number;
  error?: boolean;
  /**
   * Why the reply stopped before it was finished, when what it had written
   * stands. `error` is for a reply that has nothing but the reason.
   */
  cutShort?: string;
  /** What does not hold up about the sources, e.g. that the answer cites none of them. */
  sourceNote?: string;
  used?: Used;
  /** Of a reply that was written from what several models said. */
  council?: CouncilAnswer[];
  /** Of a message that was looked into before it was answered. */
  research?: StudyLog;
  pinned?: boolean;
  /**
   * Folded by compaction: still in the transcript, no longer sent to the model.
   *
   * An inclusion flag, deliberately NOT a tree edit — `parentId` is untouched,
   * so `activePath`, the sibling stepper and `activeLeafId` all behave exactly
   * as they did. Compaction shrinks the request, not the conversation.
   */
  folded?: boolean;
  /**
   * Resume requests made because the provider truncated the answer at its output
   * limit. Shown in the activity row, because a page that had to be assembled
   * from four requests is worth knowing about — silently stitching it would hide
   * a real reason for a seam or a repeated line.
   */
  continuations?: number;
  /** The answer is still unfinished: truncated, and out of resume attempts. */
  truncated?: boolean;
  /**
   * Errors the artifact threw while running, reported by the sandboxed frame.
   * Model-authored output, so it is treated as data everywhere it is used.
   */
  artifactErrors?: string[];
  /**
   * A capability the route refused, so this turn ran without it — today only
   * "this model does not accept tools". Not an error: the answer is real. But
   * without it the turn is indistinguishable from a model that simply chose not
   * to search or write anything, and the user's natural response — asking again,
   * more firmly — cannot work.
   *
   * Transient, like `truncated` and `artifactErrors`. It describes the route that
   * served this request rather than the message, and the durable half of the fact
   * is already kept by `lib/store/tool-support-store.ts`.
   */
  capabilityNote?: string;
  /**
   * The build could not get its file out through a tool call, so it was re-asked
   * in prose and that worked. See `lib/chat/prose-fallback.ts`.
   *
   * Transient like `capabilityNote`, and pointedly *not* an error: the recovery
   * used to leave `error` set for its whole run, which rendered a finished build
   * in the failure style — red, unwrapped, with its artifact card suppressed.
   * The flag is cleared when the recovery starts and this note carries the fact
   * instead.
   */
  recoveryNote?: string;
  /**
   * The checklist the model kept with `todo_write` during this turn, as it last
   * wrote it. Shown in the reply so a multi-step answer says where it got to.
   */
  todos?: TodoItem[];
  /**
   * Facts about the user this turn suggested remembering. Nothing is saved
   * until the user picks Save; each fact leaves the list once decided.
   */
  memoryProposals?: string[];
  /** This reply is a second opinion on the reply with this id, by another model. */
  secondOpinionOf?: string;
  /**
   * The turn ran out of budget before it ran out of work.
   *
   * `stoppedBy` is the sentence; `stopReason` is what the UI branches on, since
   * each stop deserves a different control — a round cap gets a Continue button,
   * a cost ceiling gets a settings link, and a detected loop gets neither
   * because another identical round is not what the user needs.
   *
   * These used to be one line of italic prose appended to the answer, which made
   * "carry on" something the user had to reconstruct and retype. Transient, like
   * the fields above: the workspace and ledger are what actually persist, and
   * they are what a resumed turn reads.
   */
  stoppedBy?: string;
  /** `BY_PERSON` in `told.ts` when somebody pressed Stop: that needs no sentence. */
  stopReason?: string;
  /** The plan the person said yes to in this turn. */
  plan?: string;
  /** Round-cap resumptions already spent on this turn, for the auto allowance. */
  resumeCount?: number;
  /**
   * Binary deliverables this turn produced — the .xlsx, .docx or .pdf that
   * `run_python` wrote.
   *
   * The bytes live in their own IndexedDB store keyed by conversation and path;
   * this is the pointer, so the turn that produced a file is the turn that
   * offers it. Without it a generated spreadsheet would exist and be invisible,
   * which is the same failure as not generating it.
   *
   * Transient, like the fields above: the store is the durable record, and a
   * reload lists it from there.
   */
  /** Blocks of its text that only show a part of a file (`blockKey`). They are read where they stand. */
  excerpts?: string[];
  producedFiles?: { path: string; size: number; mime: string }[];
  /** This was handed over to Code, which writes here how it went. */
  handoff?: import("@/lib/handoff/outcome").Handoff;
  /**
   * Tree parent (previous turn on this branch), or null/undefined for a root.
   * Enables edit-branches and regenerate-variants: siblings share a parentId.
   */
  parentId?: string | null;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  modelId?: string;
  /** Owning project (shared instructions/knowledge injection, §4.5). */
  projectId?: string | null;
  /**
   * Last message on the branch the user was viewing. Persisted with the
   * conversation (not in browser-local UI state) so the same branch is restored
   * on another device. `activeFromLeaf` rebuilds the pointer map from it.
   */
  activeLeafId?: string | null;
  pinned?: boolean;
  /**
   * Created in incognito, so it exists only in memory for this session.
   *
   * In-memory ONLY — no driver writes it, because nothing about a temporary
   * conversation is written at all. It is kept in the store's list rather than
   * omitted so every existing lookup (`conversations.find(...)` for the active
   * model, project and title) keeps working; the history rail hides these, and
   * leaving incognito discards them.
   */
  temporary?: boolean;
  createdAt: number;
  updatedAt: number;
}

export const uuid = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** One line of the model's own checklist (`todo_write`). */
export interface TodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
}
