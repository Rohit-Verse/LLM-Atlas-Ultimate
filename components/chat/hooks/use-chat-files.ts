"use client";

import * as React from "react";
import { useShallow } from "zustand/react/shallow";
import { announce } from "@/lib/atlas-events";
import { listArtifactsForConversation, listVersions, pathOf } from "@/lib/chat/artifact-repo";
import type { Artifact } from "@/lib/chat/artifact-sandbox";
import { entryPathOf, fileKind, isShown } from "@/lib/chat/file-kinds";
import { listBlobs } from "@/lib/chat/files/blob-repo";
import { growingFiles, mayHoldFiles, workedOn } from "@/lib/chat/made-files";
import { isRunning, NO_CONVERSATION, useChatRunStore } from "@/lib/chat/session/run-store";
import { titleIn } from "@/lib/chat/artifact-extract";
import { bindWorkspace, toRelativePath, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { leftBehind } from "@/lib/chat/tree";
import { adoptFiles, filesFromMessages, keepFile, restoreVersion, versionsHere } from "@/lib/chat/workspace/sync";
import type { Attachment } from "@/lib/chat/types";
import { useChatStore } from "@/lib/store/chat-store";

export interface FileVersion extends Artifact {
  /** Counts from one. Missing for what is there now and not kept as a version yet. */
  number?: number;
  /** The reply that wrote it. Missing when it was mended, gone back to or changed by hand. */
  messageId?: string;
  at?: number;
  /** From a line of the conversation that was left, such as the first try of a reply. */
  elsewhere?: boolean;
}

/** One file of a chat with all it has been, the newest last. There is always at least one. */
export interface MadeFile {
  path: string;
  /** Under which name what a page saves is kept. */
  id?: string;
  versions: FileVersion[];
}

export const newestOf = (f: MadeFile): FileVersion => f.versions[f.versions.length - 1];

/** A file as one reply left it: what it wrote, and what was mended or changed by hand before the next one. */
export function versionFrom(f: MadeFile, messageId: string): FileVersion | undefined {
  let at = f.versions.findLastIndex((v) => v.messageId === messageId);
  if (at < 0) return undefined;
  while (at + 1 < f.versions.length && !f.versions[at + 1].messageId) at++;
  return f.versions[at];
}

const NO_FILES: MadeFile[] = [];

async function readFiles(conversationId: string, left?: ReadonlySet<string>): Promise<MadeFile[]> {
  const [records, now] = await Promise.all([listArtifactsForConversation(conversationId), workspaceSnapshot(conversationId)]);
  const files = new Map<string, MadeFile>();
  for (const rec of records) {
    const path = pathOf(rec);
    const all = await listVersions(rec.id);
    const here = versionsHere(all, left);
    // Only a reply that was tried again had it. It comes back with that reply.
    if (!here.length && !now.files.some((f) => toRelativePath(f.path) === path)) continue;
    const version = (v: (typeof all)[number]): FileVersion => ({ type: v.kind, lang: v.lang, code: v.code, title: v.title, path, number: v.versionNumber, messageId: v.messageId, at: v.createdAt });
    // What counts here goes last, whatever was made elsewhere since.
    const versions = [...all.filter((v) => !here.includes(v)).map((v) => ({ ...version(v), elsewhere: true })), ...here.map(version)];
    if (versions.length) files.set(path, { path, id: rec.id, versions });
  }
  // What a build has changed so far is kept as a version when it ends, and worth seeing before that.
  for (const f of now.files) {
    const path = toRelativePath(f.path);
    const had = files.get(path);
    const last = had && newestOf(had);
    if (last?.code === f.content) continue;
    const { kind, lang } = fileKind(path);
    const version: FileVersion = { type: last?.type ?? kind, lang: last?.lang ?? lang, code: f.content, title: titleIn(path, f.content) ?? last?.title ?? path, path };
    files.set(path, { path, id: had?.id, versions: [...(had?.versions ?? []), version] });
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** The messages of lines that were left, in the chat on screen. */
function leftNow(conversationId: string): ReadonlySet<string> | undefined {
  const { activeId, tree, messages } = useChatStore.getState();
  return activeId === conversationId ? leftBehind(tree.nodes, messages) : undefined;
}

/** The same objects for what is the same, so that a file which did not change is not drawn again. */
function settle(before: MadeFile[], after: MadeFile[]): MadeFile[] {
  const files = after.map((f) => {
    const old = before.find((b) => b.path === f.path);
    return old && old.id === f.id && old.versions.length === f.versions.length && newestOf(old).code === newestOf(f).code && newestOf(old).number === newestOf(f).number ? old : f;
  });
  return files.length === before.length && files.every((f, i) => f === before[i]) ? before : files;
}

interface Pick {
  chat: string | null;
  path: string;
  /** Null follows the newest. */
  version: number | null;
  /** The newest reply that had made something when it was picked. */
  after: string | undefined;
}

/**
 * Which file is worth having on screen.
 *
 * The one the person picked, until a later reply makes something. Then the one
 * that reply made, and of several the one the others belong to. A reply that
 * only changed a part, such as a stylesheet, leaves on screen what uses it.
 */
export function onScreen(all: readonly string[], made: readonly string[], picked: string | undefined, pickedSince: boolean): string | null {
  const there = picked && all.includes(picked) ? picked : undefined;
  if (there && pickedSince) return there;
  const shown = made.filter((p) => isShown(p) && all.includes(p));
  if (shown.length) return there && shown.includes(there) ? there : entryPathOf(shown);
  return there ?? entryPathOf(all.filter(isShown)) ?? entryPathOf(made.filter((p) => all.includes(p))) ?? entryPathOf(all);
}

/**
 * The files of a chat: what they are now, what they were, which is on screen.
 *
 * They are read again when `refresh` is called, since a tool can change one
 * without changing any message. It listens to the conversation by itself, and
 * only for which files the newest reply makes: neither an ordinary answer nor
 * the growth of a page redraws anything that uses this.
 */
export function useChatFiles(activeId: string | null) {
  const [tick, setTick] = React.useState(0);
  const refresh = React.useCallback(() => setTick((n) => n + 1), []);
  const [read, setRead] = React.useState<{ chat: string | null; files: MadeFile[]; reads: number }>({ chat: null, files: NO_FILES, reads: 0 });
  React.useEffect(() => {
    if (!activeId) return;
    let current = true;
    void readFiles(activeId, leftNow(activeId)).then(
      (files) => current && setRead((r) => ({ chat: activeId, files: settle(r.chat === activeId ? r.files : NO_FILES, files), reads: r.reads + 1 })),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [activeId, tick]);
  const files = read.chat === activeId ? read.files : NO_FILES;

  // Once for each chat that is opened. Its files may only be in its messages,
  // because it was written elsewhere, or only in their history, because it is
  // from before the two were one.
  // And whenever another line of the conversation is on screen: its files are others.
  const reading = useChatStore((s) => s.reading !== null && s.reading === activeId);
  const last = useChatStore((s) => (s.activeId === activeId ? s.messages[s.messages.length - 1]?.id : undefined));
  React.useEffect(() => {
    if (!activeId || reading || isRunning(activeId)) return;
    let current = true;
    void (async () => {
      const { activeId: now, messages } = useChatStore.getState();
      if (now !== activeId) return;
      if (!(await filesFromMessages(activeId, messages))) await adoptFiles(activeId, leftNow(activeId));
      if (current) refresh();
    })().catch(() => {
      /* the messages still have what they say */
    });
    return () => {
      current = false;
    };
  }, [activeId, reading, last, refresh]);

  // The newest reply that made something, and what. A string, so nothing here is drawn again while it stays the same.
  const newest = useChatStore((s) => {
    if (s.activeId !== activeId) return "";
    for (let i = s.messages.length - 1; i >= 0; i--) {
      const made = workedOn(s.messages[i]);
      if (made.length) return [s.messages[i].id, ...made].join("\n");
    }
    return "";
  });
  const [maker, made] = React.useMemo(() => {
    const [id, ...paths] = newest.split("\n");
    return [id || undefined, paths] as const;
  }, [newest]);

  const [pick, setPick] = React.useState<Pick | null>(null);
  const mine = pick?.chat === activeId ? pick : null;
  /** Taken away since the newest reply that made something, which still says that it made them. */
  const [gone, setGone] = React.useState<{ maker?: string; paths: string[] }>({ paths: [] });
  const all = React.useMemo(() => [...new Set([...files.map((f) => f.path), ...made.filter((p) => gone.maker !== maker || !gone.paths.includes(p))])], [files, made, gone, maker]);
  const open = onScreen(all, made, mine?.path, !!mine && mine.after === maker);
  const version = mine && mine.after === maker && mine.path === open ? mine.version : null;

  const look = React.useCallback((path: string, version: number | null = null) => setPick({ chat: activeId, path, version, after: maker }), [activeId, maker]);
  /** What a reply made, as it was then. */
  const lookAt = React.useCallback(
    (path: string, messageId: string) => {
      const file = files.find((f) => f.path === path);
      const then = file && versionFrom(file, messageId);
      look(path, then && then !== newestOf(file) ? (then.number ?? null) : null);
    },
    [files, look],
  );

  /** By hand, as a new version. */
  const keep = React.useCallback(
    async (path: string, code: string, title?: string, quietly?: boolean) => {
      if (!activeId) return;
      await keepFile(activeId, { path, code, title });
      if (!quietly) look(path);
      refresh();
    },
    [activeId, look, refresh],
  );
  const restore = React.useCallback(
    async (path: string, number: number) => {
      if (!activeId || !(await restoreVersion(activeId, path, number))) return;
      look(path);
      refresh();
      announce(`${path} is version ${number} again`);
    },
    [activeId, look, refresh],
  );

  /** Its versions stay, so a reply that is gone back to brings it back. */
  const remove = React.useCallback(
    async (path: string) => {
      const at = toWorkspacePath(path);
      if (!activeId || !at) return;
      await (await bindWorkspace(activeId)).files.remove(at);
      setGone((g) => ({ maker, paths: [...(g.maker === maker ? g.paths : []), path] }));
      refresh();
    },
    [activeId, maker, refresh],
  );

  const [blobTick, setBlobTick] = React.useState(0);
  const refreshProduced = React.useCallback(() => setBlobTick((n) => n + 1), []);
  const [blobs, setBlobs] = React.useState<{ chat: string | null; files: { path: string; size: number; mime: string }[] }>({ chat: null, files: [] });
  React.useEffect(() => {
    if (!activeId) return;
    let current = true;
    const left = leftNow(activeId);
    void listBlobs(activeId).then(
      (rows) => current && setBlobs({ chat: activeId, files: rows.filter((b) => !b.messageId || !left?.has(b.messageId)).map((b) => ({ path: b.path, size: b.size, mime: b.mime })) }),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [activeId, blobTick, last]);
  const produced = React.useMemo(() => (blobs.chat === activeId ? blobs.files : []), [blobs, activeId]);

  return {
    files,
    /** How often they were read; see `useGrowing`. */
    reads: read.reads,
    /** There is something, if only a page whose first lines are being written. */
    any: all.length > 0,
    /** The newest reply that made something. */
    maker,
    open,
    /** The person chose it, and nothing was made since. */
    picked: !!mine && mine.after === maker && mine.path === open,
    version,
    look,
    lookAt,
    keep,
    remove,
    restore,
    refresh,
    /** What tools made that is not text: pictures, spreadsheets. */
    produced,
    refreshProduced,
  };
}

/**
 * The files of a chat with what is being written right now in them.
 *
 * It changes with every few words, so it is for the pane that shows it, not
 * for the chat around that. A file that is finished stays as it was last seen
 * until it has been read back: in between, the page before it would flash up.
 */
export function useGrowing(conversationId: string | null, files: MadeFile[], reads: number): MadeFile[] {
  const writing = useChatRunStore((s) => s.running[conversationId ?? NO_CONVERSATION]);
  const latest = useChatStore((s) => {
    const last = s.messages[s.messages.length - 1];
    return writing && last?.id === writing && mayHoldFiles(last) ? last : undefined;
  });
  // What is typed goes first.
  const message = React.useDeferredValue(latest);
  const held = React.useRef<{ chat: string | null; files: Map<string, { file: Artifact; reads: number }> }>({ chat: null, files: new Map() });

  return React.useMemo(() => {
    if (held.current.chat !== conversationId) held.current = { chat: conversationId, files: new Map() };
    const hold = held.current.files;
    const now = message
      ? growingFiles(message, (path) => {
          const f = files.find((x) => x.path === path);
          return f && newestOf(f).code;
        })
      : [];
    for (const file of now) hold.set(file.path!, { file, reads });
    for (const [path, h] of hold) if (reads > h.reads && !now.some((f) => f.path === path)) hold.delete(path);
    if (!hold.size) return files;

    const out = files.map((f) => {
      const live = hold.get(f.path)?.file;
      return live && live.code !== newestOf(f).code ? { ...f, versions: [...f.versions, live] } : f;
    });
    for (const [path, { file }] of hold) if (!files.some((f) => f.path === path)) out.push({ path, versions: [file] });
    return out;
  }, [conversationId, message, files, reads]);
}

/** What the person attached on the way to here, newest first. Of two files with one name, the later. */
export function useAttached(): Attachment[] {
  return useChatStore(
    useShallow((s) => {
      const newest = new Map<string, Attachment>();
      for (const a of s.messages.flatMap((m) => (m.role === "user" ? (m.attachments ?? []) : []))) {
        newest.delete(a.name);
        if (!a.failed && !a.pointed) newest.set(a.name, a);
      }
      return [...newest.values()].reverse();
    }),
  );
}
