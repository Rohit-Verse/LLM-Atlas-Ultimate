/**
 * The shared vocabulary of the agent core.
 *
 * Chat and Code used to describe a turn differently — a flat string with side
 * fields in one, a private event union in the other — which is why a capability
 * built for one never reached the other. These are the types both now speak.
 *
 * Pure: no React, no fetch, no catalog.
 */

/** What a tool hands back. A structural superset of chat's `ToolResult`. */
export interface AgentToolResult {
  /** Returned to the model as the tool message. */
  content: string;
  isError?: boolean;
  sources?: { title: string; url: string; snippet: string }[];
  /** What the model is to look at. A tool message holds only text, so they follow the round's results. */
  images?: { label: string; url: string }[];
  /** Said to the model with the result, and to nobody else. */
  note?: string;
  /** A short human label for the UI ("3 files", "exit 0"). Never sent to the model. */
  display?: string;
  /** Anything the host wants carried to its own UI (a file change, a diff). */
  meta?: unknown;
  /** Something to show the person in the reply itself, such as a live card. Never sent to the model. */
  card?: unknown;
}

/**
 * One piece of an assistant turn, in the order it happened.
 *
 * A call and its result are a single part rather than two: nothing ever needs
 * one without the other, and a renderer that has to pair them up by id is a
 * renderer that can get it wrong.
 */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; ms?: number }
  | {
      type: "tool";
      id: string;
      name: string;
      /** Raw JSON arguments, possibly partial while `status` is "writing". */
      arguments: string;
      status: "writing" | "running" | "done" | "error";
      result?: string;
      display?: string;
      /** Wall-clock run time, set when the tool finishes. */
      ms?: number;
      /** What it found, drawn for the person. The host knows its shape. */
      card?: unknown;
    }
  | { type: "image"; url: string; mime?: string };

export type ToolPart = Extract<MessagePart, { type: "tool" }>;

/** Progress, as it happens. Deltas, so a journal of them stays linear in size. */
export type AgentEvent =
  /** A model request is about to be made. `round` counts tool rounds completed. */
  | { type: "round_start"; round: number; resume: number }
  /** `content` is the whole answer text of this round so far, seam-stitched. */
  | { type: "text"; delta: string; content: string }
  /** The round's text was preamble to a tool call; the answer starts over. */
  | { type: "text_reset" }
  /**
   * What this request gave is taken back, because it is made again or was not
   * what it should have been. `content` is what stands of the round's text,
   * `thinking` of all the thinking, and `calls` are those that are gone.
   */
  | { type: "text_rewind"; content: string; thinking: string; calls: string[] }
  /** The model ended its turn with work left, and was told so. See `replies.ts`. */
  | { type: "nudge"; kind: "empty" | "reasoning_only" | "announced" | "unfinished" | "stuck" }
  /** Older rounds were replaced by a summary, to stay inside the model's window. */
  | { type: "compacted"; before: number; after: number }
  | { type: "thinking"; delta: string }
  | { type: "image"; url: string; mime?: string }
  | { type: "tool_writing"; id: string; name: string; args: string }
  /** The model has finished writing a call. It has not run yet. */
  | { type: "tool_call"; id: string; name: string; arguments: string }
  /** The model's stream for this round has ended. */
  | { type: "model_done"; round: number; finishReason?: string }
  | { type: "tool_start"; id: string; name: string; arguments: string }
  | { type: "tool_result"; id: string; name: string; result: AgentToolResult; ms: number }
  | { type: "round_end"; round: number; calls: { id: string; name: string; arguments: string; result?: string }[] }
  | { type: "usage"; promptTokens?: number; completionTokens?: number; imageTokens?: number }
  | { type: "sources"; sources: { title: string; url: string; snippet: string }[] }
  | { type: "continue"; attempt: number; max: number }
  | { type: "context"; chars: number }
  | { type: "capability"; capability: "tools"; supported: false }
  | { type: "tool_protocol"; protocol: "text" }
  | { type: "meta"; provider?: string; model?: string }
  /** The model asked for is quiet or down, so this one has been asked as well. See `swap.ts`. */
  | { type: "asking"; model: string; because: "slow" | "failed" | "again" }
  | { type: "steering"; messages: number }
  | { type: "error"; message: string; code?: string };
