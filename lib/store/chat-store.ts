"use client";

import { create } from "zustand";
import { chatRepo } from "@/lib/chat/repo";
import { uuid, type ChatMessage, type Conversation } from "@/lib/chat/types";
import {
  emptyTree,
  activePath,
  activeLeafId,
  putNode,
  patchNode,
  selectSibling as selectSiblingPure,
  activeFromLeaf,
  pathTo,
  treeFromList,
  type Tree,
} from "@/lib/chat/tree";
import { clearBranchState, loadBranchState } from "@/lib/chat/branch-state";
import { forgetPython } from "@/lib/chat/exec/runtime";
import { forgetTerminals } from "@/lib/chat/shell/terminals";
import { forgetSide } from "@/lib/side/side-chat";
import { forgetJobs } from "@/lib/work/jobs";
import { isIncognito, markSaved, markTemporary } from "@/lib/chat/incognito";
import { paidUsd } from "@/lib/chat/paid";

/** What a chat is called until it has a name: the beginning of its first message. */
export function titleFrom(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > 48 ? `${t.slice(0, 48)}…` : t || "New chat";
}

interface ChatState {
  conversations: Conversation[];
  activeId: string | null;
  /** DAG of turns for the active conversation. */
  tree: Tree;
  /** Derived active path — what the thread renders. */
  messages: ChatMessage[];
  /** Conversations something still goes on in while another one is on screen, as they are now. */
  elsewhere: Record<string, Tree>;
  hydrated: boolean;
  /** The conversation whose messages are being read, so "empty" is not said of one that is not. */
  reading: string | null;
  remote: boolean;

  init: () => Promise<void>;
  select: (id: string) => Promise<void>;
  newChat: () => void;
  ensureConversation: (
    firstText: string,
    modelId?: string,
    projectId?: string | null,
  ) => Promise<string>;
  setProject: (conversationId: string, projectId: string | null) => Promise<void>;
  /**
   * Something goes on in a conversation: until it is over, its messages stay at
   * hand wherever the person goes, and coming back shows them as they are now.
   * Returns what ends that.
   */
  keep: (conversationId: string) => () => void;
  /** Its messages, when it is on screen or something goes on in it. */
  treeOf: (conversationId: string) => Tree | undefined;
  /**
   * Add a turn. If `msg.parentId` is undefined it attaches to the active leaf
   * (normal append); pass an explicit parentId to create a sibling branch
   * (edit / regenerate). Persists when `persist` is true.
   *
   * This and the next two act on the conversation on screen unless told which.
   */
  addMessage: (msg: ChatMessage, persist?: boolean, conversationId?: string | null) => Promise<void>;
  patchMessage: (id: string, patch: Partial<ChatMessage>, conversationId?: string | null) => void;
  persistMessage: (id: string, conversationId?: string | null) => Promise<void>;
  /** Remember which model a conversation uses, so reopening it restores it. */
  setConversationModel: (conversationId: string, modelId: string) => Promise<void>;
  /** Read a conversation's messages without opening it. For search. */
  loadMessages: (conversationId: string) => Promise<ChatMessage[]>;
  /**
   * Fold or unfold turns, in memory **and** on disk.
   *
   * Compaction used to go through `patchMessage`, which is in-memory only — so
   * `ChatRepo.updateMessage` had no callers at all and a compacted thread
   * un-compacted itself on reload, sending the full history again and
   * re-triggering the same auto-fold. The whole derived-summary design rests on
   * one boolean per message surviving; this is what makes it survive.
   *
   * One batched write rather than one per message: forty sequential `set()`
   * calls is forty renders of the entire thread.
   */
  foldMessages: (ids: string[], folded: boolean) => Promise<void>;
  /** Pin or unpin a turn, persisted for the same reason folding is. */
  setPinned: (id: string, pinned: boolean) => Promise<void>;
  /** Switch which sibling is shown at a branch point. */
  selectSibling: (id: string) => void;
  /** Remember which branch is being viewed, on the conversation itself. */
  persistActiveLeaf: (conversationId: string) => Promise<void>;
  /** Copy history up to `messageId` into a new conversation, with the files as they were then. Returns its id. */
  forkConversation: (messageId: string) => Promise<string | null>;
  /** A new conversation with the files of this one and none of its messages. Returns its id. */
  startFromFiles: (conversationId: string) => Promise<string | null>;
  /** Discard in-memory-only conversations created in incognito. */
  dropTemporary: () => void;
  rename: (id: string, title: string) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const repo = () => chatRepo();

function bumpConversation(list: Conversation[], id: string): Conversation[] {
  const now = Date.now();
  return list
    .map((c) => (c.id === id ? { ...c, updatedAt: now } : c))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

/** What a chat made belongs to it, so a copy needs its own: with only the words it would talk about files it does not have. */
async function bringFiles(from: string, to: string, messages?: ReadonlyMap<string, string>): Promise<void> {
  try {
    await (await import("@/lib/chat/workspace/copy")).copyFiles(from, to, messages);
  } catch (e) {
    console.warn("[chat] the files of a copied chat did not come along", e);
  }
}

/** A new chat is a saved one or a temporary one, and stays that wherever the person goes next. */
function begin(id: string): { temporary?: true } {
  if (isIncognito()) {
    markTemporary(id);
    return { temporary: true };
  }
  markSaved([id]);
  return {};
}

/** How many things go on in each conversation. Not state: nothing renders from it. */
const goingOn = new Map<string, number>();

const without = <T,>(map: Record<string, T>, id: string): Record<string, T> => {
  if (!(id in map)) return map;
  const { [id]: _gone, ...rest } = map;
  return rest;
};

const treeIn = (s: ChatState, id: string | null | undefined): Tree | undefined =>
  id === undefined || id === s.activeId ? (s.reading !== null && s.reading === s.activeId ? undefined : s.tree) : id ? s.elsewhere[id] : undefined;

const withTree = (s: ChatState, id: string | null | undefined, tree: Tree): Partial<ChatState> =>
  id && id !== s.activeId ? { elsewhere: { ...s.elsewhere, [id]: tree } } : { tree, messages: activePath(tree) };

/** Another conversation comes on screen. The one that was there is kept when something still goes on in it. */
function show(s: ChatState, id: string | null, tree: Tree): Pick<ChatState, "activeId" | "tree" | "messages" | "elsewhere" | "reading"> {
  const left = s.activeId;
  const kept = left && left !== id && goingOn.has(left) && s.reading !== left ? { ...s.elsewhere, [left]: s.tree } : s.elsewhere;
  return { activeId: id, tree, messages: activePath(tree), elsewhere: id ? without(kept, id) : kept, reading: null };
}

/** Fold in a derived cost once tokens are known (kept alongside the node). */
function withCost(msg: ChatMessage): ChatMessage {
  if (
    msg.role === "assistant" &&
    msg.completionTokens != null &&
    msg.costUsd == null
  ) {
    return {
      ...msg,
      costUsd: paidUsd(
        msg.model,
        msg.promptTokens,
        msg.completionTokens,
        msg.imageTokens,
      ),
    };
  }
  return msg;
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: [],
  activeId: null,
  tree: emptyTree(),
  messages: [],
  elsewhere: {},
  hydrated: false,
  reading: null,
  remote: false,

  async init() {
    if (get().hydrated) return;
    try {
      const stored = await (await repo()).listConversations();
      const remote = (await repo()).remote;
      // Read twice at once, the first one counts: a chat may be gone since.
      if (get().hydrated) return;
      markSaved(stored.map((c) => c.id));
      // Somebody who writes at once has a chat before the list has been read, and
      // the list as it was then does not have it.
      set((s) => {
        const begun = new Set(s.conversations.map((c) => c.id));
        const all = [...s.conversations, ...stored.filter((c) => !begun.has(c.id))];
        return {
          conversations: all.sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || b.updatedAt - a.updatedAt),
          hydrated: true,
          remote,
        };
      });
      // Collect builds whose conversation is gone: the ones left by every delete
      // before the cascade existed, and by every temporary chat before P16 gated
      // artifact writes.
      //
      // `authoritative` is only claimed for the local drivers, where the list
      // just read is complete by construction. The remote driver's
      // `listConversations()` sets no limit and PostgREST caps rows server-side,
      // so a long list can come back truncated with no error — and this sweep
      // deletes on the strength of an absence. Never from a list that might be
      // short. Fire-and-forget: nothing on screen waits for it.
      void import("@/lib/chat/artifact-gc")
        .then((m) =>
          m.sweepOrphanedBuilds(
            get().conversations.map((c) => c.id),
            { authoritative: !remote && !isIncognito() },
          ),
        )
        .catch(() => {});
    } catch (e) {
      console.warn("[chat] failed to load conversations", e);
      set({ hydrated: true, remote: (await repo()).remote });
    }
  },

  async select(id) {
    if (get().activeId === id) return;
    // What goes on in it is further than what is saved of it.
    const kept = get().elsewhere[id];
    if (kept) return set((s) => show(s, id, kept));
    set((s) => ({ ...show(s, id, emptyTree()), reading: id }));
    try {
      const list = await (await repo()).listMessages(id);
      const base = treeFromList(list);
      // The persisted leaf is authoritative and syncs across devices. The old
      // localStorage pointer map is still honoured as a fallback so a user who
      // upgrades mid-conversation doesn't get bounced to another branch.
      const stored = get().conversations.find((c) => c.id === id)?.activeLeafId;
      const fromLeaf = activeFromLeaf(base.nodes, stored);
      const tree: Tree = {
        ...base,
        active: Object.keys(fromLeaf).length ? fromLeaf : loadBranchState(id),
      };
      set((s) => {
        if (s.activeId === id) return s.reading === id ? { tree, messages: activePath(tree), reading: null } : s;
        // Left before it had come, and something was begun in it.
        return goingOn.has(id) && !s.elsewhere[id] ? { elsewhere: { ...s.elsewhere, [id]: tree } } : s;
      });
    } catch (e) {
      console.warn("[chat] failed to load messages", e);
      set((s) => (s.reading === id ? { reading: null } : s));
    }
  },

  newChat() {
    set((s) => show(s, null, emptyTree()));
  },

  keep(id) {
    goingOn.set(id, (goingOn.get(id) ?? 0) + 1);
    let over = false;
    return () => {
      if (over) return;
      over = true;
      const left = (goingOn.get(id) ?? 1) - 1;
      if (left > 0) return void goingOn.set(id, left);
      goingOn.delete(id);
      // It is all saved, and read again when it is opened.
      set((s) => ({ elsewhere: without(s.elsewhere, id) }));
    };
  },

  treeOf: (id) => treeIn(get(), id),

  async ensureConversation(firstText, modelId, projectId) {
    const existing = get().activeId;
    if (existing) return existing;
    const id = uuid();
    const now = Date.now();
    const conv: Conversation = {
      id,
      title: titleFrom(firstText),
      modelId,
      projectId: projectId ?? null,
      ...begin(id),
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({ conversations: [conv, ...s.conversations], activeId: id }));
    try {
      await (await repo()).createConversation({ id, title: conv.title, modelId, projectId });
    } catch (e) {
      console.warn("[chat] failed to create conversation", e);
    }
    return id;
  },

  async startFromFiles(conversationId) {
    const from = get().conversations.find((c) => c.id === conversationId);
    if (!from) return null;
    const { modelId, projectId = null } = from;
    const title = `${from.title} (copy)`;
    const id = uuid();
    const now = Date.now();
    const conv: Conversation = {
      id,
      title,
      modelId,
      projectId,
      ...begin(id),
      createdAt: now,
      updatedAt: now,
    };
    await bringFiles(conversationId, id);
    set((s) => ({ conversations: [conv, ...s.conversations], ...show(s, id, emptyTree()) }));
    try {
      await (await repo()).createConversation({ id, title, modelId, projectId });
    } catch (e) {
      console.warn("[chat] failed to start conversation", e);
    }
    return id;
  },

  async setProject(conversationId, projectId) {
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId ? { ...c, projectId } : c,
      ),
    }));
    try {
      await (await repo()).updateConversation(conversationId, { projectId });
    } catch (e) {
      console.warn("[chat] failed to set project", e);
    }
  },

  async addMessage(msg, persist = false, conversationId) {
    const convId = conversationId === undefined ? get().activeId : conversationId;
    const there = treeIn(get(), convId);
    if (!there) return;
    const node = withCost(msg.parentId === undefined ? { ...msg, parentId: activeLeafId(there) } : msg);
    set((s) => withTree(s, convId, putNode(treeIn(s, convId) ?? there, node)));
    if (convId) void get().persistActiveLeaf(convId);
    if (persist && convId) {
      try {
        await (await repo()).addMessage(convId, node);
        set((s) => ({ conversations: bumpConversation(s.conversations, convId) }));
      } catch (e) {
        console.warn("[chat] failed to persist message", e);
      }
    }
  },

  patchMessage(id, patch, conversationId) {
    set((s) => {
      const there = treeIn(s, conversationId);
      const cur = there?.nodes[id];
      if (!there || !cur) return s;
      const merged = withCost({ ...cur, ...patch });
      const tree = patchNode(there, id, merged);
      if (conversationId && conversationId !== s.activeId) return withTree(s, conversationId, tree);

      // `patchNode` only replaces one node's content — it never changes the
      // DAG's shape or the `active` pointers, so re-walking the whole tree
      // would provably return the same sequence of ids. Splicing the one
      // changed entry instead keeps every *other* ChatMessage's object
      // identity stable across a streaming flush, which is what lets the
      // memoized MessageBubble skip re-rendering all the messages that did
      // not change. This runs ~20x/second while a response streams.
      const idx = s.messages.findIndex((m) => m.id === id);
      const messages =
        idx === -1
          ? // Patched node isn't on the visible path (a background branch).
            // Fall back to the full walk so behaviour is unchanged.
            activePath(tree)
          : s.messages.map((m, i) => (i === idx ? merged : m));

      return { tree, messages };
    });
  },

  async persistMessage(id, conversationId) {
    const convId = conversationId === undefined ? get().activeId : conversationId;
    const msg = treeIn(get(), convId)?.nodes[id];
    if (!convId || !msg) return;
    try {
      await (await repo()).addMessage(convId, msg);
      set((s) => ({ conversations: bumpConversation(s.conversations, convId) }));
    } catch (e) {
      console.warn("[chat] failed to persist message", e);
    }
  },

  async setConversationModel(conversationId, modelId) {
    const cur = get().conversations.find((c) => c.id === conversationId);
    if (!cur || cur.modelId === modelId) return;
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, modelId } : c)),
    }));
    try {
      await (await repo()).updateConversation(conversationId, { modelId });
    } catch (e) {
      console.warn("[chat] failed to save the conversation's model", e);
    }
  },

  async loadMessages(conversationId) {
    // Text only: this feeds search, which has no use for image bytes.
    return (await repo()).listMessages(conversationId, { withFiles: false });
  },

  async foldMessages(ids, folded) {
    const convId = get().activeId;
    if (!convId || !ids.length) return;

    // Memory first, in one `set`. The UI must not wait on IndexedDB to show a
    // fold the user just asked for, and forty separate updates would be forty
    // renders of the whole thread.
    set((s) => {
      let tree = s.tree;
      for (const id of ids) {
        const cur = tree.nodes[id];
        if (cur) tree = patchNode(tree, id, { ...cur, folded });
      }
      return { tree, messages: activePath(tree) };
    });

    try {
      await (await repo()).updateMessages(
        convId,
        ids.map((id) => ({ id, patch: { folded } })),
      );
    } catch (e) {
      // The fold still holds for this session. Worth saying, because the thing
      // that silently failed is precisely durability.
      console.warn("[chat] failed to persist fold", e);
    }
  },

  async setPinned(id, pinned) {
    const convId = get().activeId;
    if (!convId) return;
    get().patchMessage(id, { pinned });
    try {
      await (await repo()).updateMessage(convId, id, { pinned });
    } catch (e) {
      console.warn("[chat] failed to persist pin", e);
    }
  },

  selectSibling(id) {
    set((s) => {
      const active = selectSiblingPure(s.tree, id);
      const tree: Tree = { ...s.tree, active };
      return { tree, messages: activePath(tree) };
    });
    const convId = get().activeId;
    if (convId) void get().persistActiveLeaf(convId);
  },

  /**
   * Save which branch is being viewed, as the id of its last message.
   *
   * Fire-and-forget: this is a UI hint, and a failed write should never
   * interrupt the conversation. Skipped when the leaf hasn't actually moved, so
   * streaming a reply doesn't issue a write per token flush.
   */
  async persistActiveLeaf(conversationId) {
    const there = treeIn(get(), conversationId);
    if (!there) return;
    const leaf = activeLeafId(there);
    const current = get().conversations.find((c) => c.id === conversationId);
    if (!current || current.activeLeafId === leaf) return;
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId ? { ...c, activeLeafId: leaf } : c,
      ),
    }));
    try {
      await (await repo()).updateConversation(conversationId, { activeLeafId: leaf });
    } catch {
      /* branch memory is a nicety; never surface this */
    }
  },

  /**
   * Copy the conversation up to and including `messageId` into a new one.
   *
   * Distinct from a sibling branch: branches live inside one conversation and
   * share its history, while a fork is a separate thread that can diverge
   * without cluttering the original. Ids are regenerated so the two never share
   * message rows.
   */
  async forkConversation(messageId) {
    const { tree, activeId, conversations } = get();
    const prefix = pathTo(tree.nodes, messageId);
    if (prefix.length === 0) return null;

    const source = conversations.find((c) => c.id === activeId);
    const newId = uuid();
    const now = Date.now();
    const title = `${source?.title ?? titleFrom(prefix[0].content)} (copy)`;

    // Rewrite parent links onto the new ids as we copy.
    const idMap = new Map<string, string>();
    const copies: ChatMessage[] = prefix.map((m, i) => {
      const id = uuid();
      idMap.set(m.id, id);
      return {
        ...m,
        id,
        parentId: i === 0 ? null : (idMap.get(m.parentId ?? "") ?? null),
        createdAt: now + i,
      };
    });

    const conv: Conversation = {
      id: newId,
      title,
      modelId: source?.modelId,
      projectId: source?.projectId ?? null,
      // A copy of a chat that is not saved is not saved either.
      ...begin(newId),
      activeLeafId: copies[copies.length - 1].id,
      createdAt: now,
      updatedAt: now,
    };

    set((s) => ({ conversations: [conv, ...s.conversations] }));
    if (activeId) await bringFiles(activeId, newId, idMap);
    try {
      const r = await repo();
      await r.createConversation({
        id: newId,
        title,
        modelId: source?.modelId,
        projectId: source?.projectId ?? null,
      });
      for (const m of copies) await r.addMessage(newId, m);
      await r.updateConversation(newId, { activeLeafId: conv.activeLeafId });
    } catch (e) {
      console.warn("[chat] failed to fork conversation", e);
    }

    set((s) => show(s, newId, treeFromList(copies)));
    return newId;
  },

  /**
   * Forget every temporary conversation.
   *
   * Called when incognito is toggled in either direction. Nothing to delete from
   * storage — they were never written — so this is a pure in-memory drop, and it
   * is what makes "this conversation disappears when you leave it" true rather
   * than merely hidden.
   */
  dropTemporary() {
    const gone = get().conversations.filter((c) => c.temporary).map((c) => c.id);
    gone.forEach(forgetPython);
    gone.forEach(forgetTerminals);
    gone.forEach((id) => (forgetSide(`chat:${id}`), forgetJobs(`chat:${id}`)));
    set((s) => {
      const conversations = s.conversations.filter((c) => !c.temporary);
      const elsewhere = gone.reduce(without, s.elsewhere);
      const activeGone =
        s.activeId != null && !conversations.some((c) => c.id === s.activeId);
      return activeGone
        ? { conversations, elsewhere, activeId: null, tree: emptyTree(), messages: [] }
        : { conversations, elsewhere };
    });
  },

  async rename(id, title) {
    const clean = title.trim() || "Untitled";
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, title: clean } : c,
      ),
    }));
    try {
      await (await repo()).updateConversation(id, { title: clean });
    } catch (e) {
      console.warn("[chat] failed to rename", e);
    }
  },

  async togglePin(id) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const pinned = !conv.pinned;
    set((s) => ({
      conversations: s.conversations
        .map((c) => (c.id === id ? { ...c, pinned } : c))
        .sort(
          (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
        ),
    }));
    try {
      await (await repo()).updateConversation(id, { pinned });
    } catch (e) {
      console.warn("[chat] failed to pin", e);
    }
  },

  async remove(id) {
    const wasActive = get().activeId === id;
    clearBranchState(id);
    forgetPython(id);
    forgetTerminals(id);
    forgetSide(`chat:${id}`);
    forgetJobs(`chat:${id}`);
    // Drop the past-chat search index too. A deleted conversation that still
    // turned up in `search_past_chats` would be a deletion that didn't delete.
    // Fire-and-forget and dynamically imported so this store stays free of the
    // IndexedDB layer, matching how projects-store drops its RAG index.
    void import("@/lib/chat/chat-index")
      .then((m) => m.clearConversationIndex(id))
      .catch(() => {});
    // And the build. Artifacts, their version history, their `window.storage`
    // rows and the `/workspace` filesystem are all keyed by conversation id and
    // all outlived the conversation — the same "deletion that didn't delete"
    // the line above exists to prevent.
    void import("@/lib/chat/artifact-gc")
      .then((m) => m.deleteBuild(id))
      .catch(() => {});
    void import("@/lib/hooks/use-unsent").then((m) => m.forgetUnsent(`chat:${id}`)).catch(() => {});
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      elsewhere: without(s.elsewhere, id),
      ...(wasActive ? { activeId: null, tree: emptyTree(), messages: [] } : {}),
    }));
    try {
      await (await repo()).deleteConversation(id);
    } catch (e) {
      console.warn("[chat] failed to delete", e);
    }
  },
}));
