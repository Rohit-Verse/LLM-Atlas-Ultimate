/**
 * Messages typed while Atlas is still answering.
 *
 * They go out in order, one per answer, once the conversation is on screen and
 * nothing is running. After Stop or a failed answer they wait: sending the next
 * one by itself would carry on with something the person just stopped.
 */
import { create } from "zustand";
import { uuid, type Attachment } from "./types";

export interface QueuedMessage {
  id: string;
  text: string;
  attachments: Attachment[];
}

export interface Line {
  items: QueuedMessage[];
  /** Waiting for the person to say go. */
  held: boolean;
}

export const useQueueStore = create<{ lines: Record<string, Line> }>()(() => ({ lines: {} }));

const change = (chat: string, update: (line: Line) => Line) =>
  useQueueStore.setState((s) => {
    const { [chat]: line = { items: [], held: false }, ...rest } = s.lines;
    const next = update(line);
    return { lines: next.items.length ? { ...rest, [chat]: next } : rest };
  });

export function enqueue(chat: string, text: string, attachments: Attachment[] = []): void {
  change(chat, (l) => ({ items: [...l.items, { id: uuid(), text, attachments }], held: false }));
}

/** Take one out: the first, or the one asked for. */
export function dequeue(chat: string, id?: string): QueuedMessage | undefined {
  const items = useQueueStore.getState().lines[chat]?.items ?? [];
  const item = id ? items.find((i) => i.id === id) : items[0];
  if (item) change(chat, (l) => ({ ...l, items: l.items.filter((i) => i.id !== item.id) }));
  return item;
}

/** A chat got its id, or it is gone and nothing waits for it any more. */
export const moveQueue = (from: string, to?: string): void =>
  useQueueStore.setState((s) => {
    const { [from]: line, ...rest } = s.lines;
    return line ? { lines: to ? { ...rest, [to]: line } : rest } : s;
  });

export const holdQueue = (chat: string): void => change(chat, (l) => ({ ...l, held: true }));
export const releaseQueue = (chat: string): void => change(chat, (l) => ({ ...l, held: false }));
