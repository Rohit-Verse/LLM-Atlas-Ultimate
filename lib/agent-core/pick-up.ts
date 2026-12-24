/**
 * Taking a turn up again where it was cut off, or where a limit ended it.
 *
 * What it had done is in its parts. They are put back the way the model saw
 * them, every call with its result, so it goes on from there. A reply that was
 * cut off in the middle of its work used to do all of it a second time.
 *
 * Pure.
 */
import type { LoopCall, LoopMessage } from "./loop";
import type { MessagePart } from "./types";

/** The result of a call that was cut off before it came back. */
export const CUT_OFF = "Interrupted before it finished.";

const NOT_KNOWN = `${CUT_OFF} What it did is not known. Make the call again if you still need it. If it may already have changed something outside this chat, check that first.`;

/** Between two things said one after the other, so the conversation still alternates. */
const GO_ON = "Go on.";

export interface PickedUp {
  /** What was done, for the record of the turn. */
  parts: MessagePart[];
  /** The same, as the model saw it. */
  messages: LoopMessage[];
  calls: LoopCall[];
  /** The text it was in the middle of, or "". */
  cut: string;
}

const isObject = (json: string): boolean => {
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === "object" && v !== null && !Array.isArray(v);
  } catch {
    return false;
  }
};

/**
 * `more` is for a turn that ended in whole sentences but with work left: it is
 * said after them. Without it the last text is taken to be cut off.
 */
export function pickUp(earlier: readonly MessagePart[], more?: string): PickedUp {
  const parts = earlier.flatMap((p): MessagePart[] => {
    if (p.type === "text") return p.text.trim() ? [{ ...p }] : [];
    if (p.type !== "tool") return [{ ...p }];
    if (p.status === "writing") return [];
    return [p.result === undefined ? { ...p, status: "error", result: CUT_OFF } : { ...p }];
  });
  // A thought that led to nothing is had again.
  while (parts[parts.length - 1]?.type === "thinking") parts.pop();

  const messages: LoopMessage[] = [];
  const calls: LoopCall[] = [];
  let said = "";
  let thought = "";
  let made: LoopCall[] = [];
  /** What was said stands alone when nothing was called after it. */
  const standAlone = () => {
    if (said) messages.push({ role: "assistant", content: said }, { role: "user", content: GO_ON });
    said = thought = "";
  };
  const close = () => {
    if (!made.length) return;
    messages.push(
      {
        role: "assistant",
        content: said,
        tool_calls: made.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })),
        ...(thought ? { reasoning_content: thought } : {}),
      },
      ...made.map((c): LoopMessage => ({ role: "tool", tool_call_id: c.id, content: c.result === CUT_OFF ? NOT_KNOWN : c.result })),
    );
    calls.push(...made);
    said = thought = "";
    made = [];
  };
  for (const p of parts) {
    if (p.type === "tool") made.push({ id: p.id, name: p.name, arguments: isObject(p.arguments) ? p.arguments : "{}", result: p.result });
    else if (p.type === "thinking") {
      close();
      if (said) standAlone();
      thought = thought ? `${thought}\n${p.text}` : p.text;
    } else if (p.type === "text") {
      close();
      if (said) standAlone();
      said = p.text;
    }
  }
  close();
  if (more) {
    if (said) messages.push({ role: "assistant", content: said });
    if (messages.length) messages.push({ role: "user", content: more });
    said = "";
  }
  return { parts, messages, calls, cut: said };
}
