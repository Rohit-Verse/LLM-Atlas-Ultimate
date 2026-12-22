"use client";

import * as React from "react";
import { extractArtifact, type Artifact, type ArtifactFile } from "@/components/chat/artifact-panel";
import {
  DEFAULT_PATH,
  listArtifactsForConversation,
  listVersions,
  pathOf,
  recordVersion,
  revertToVersion,
  type ArtifactRecord,
} from "@/lib/chat/artifact-repo";
import { listBlobs, type BlobInfo } from "@/lib/chat/files/blob-repo";
import type { ChatMessage } from "@/lib/chat/types";
import { entryPathOf } from "@/lib/chat/workspace/mirror";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { EMPTY_SNAPSHOT, type WorkspaceSnapshot } from "@/lib/chat/workspace/types";
import { announce } from "@/lib/atlas-events";

/** One file's persisted history, plus the record that owns its storage namespace. */
interface StoredFile {
  path: string;
  record: ArtifactRecord;
  versions: Artifact[];
}

/**
 * What a conversation has made: its artifacts (by file, with versions), its
 * build workspace, and the binaries its tools produced.
 *
 * Each is read from IndexedDB and re-read when its `bump` is called, because a
 * tool can change storage without changing any message — a patch never
 * appears in the transcript — so nothing else would tell the screen to look.
 */
export function useChatArtifacts(
  activeId: string | null,
  messages: ChatMessage[],
  streaming: boolean,
) {
  const [artifactRecord, setArtifactRecord] = React.useState<ArtifactRecord | null>(null);
  const [storedFiles, setStoredFiles] = React.useState<StoredFile[]>([]);
  /** Which file the panel is showing. Null follows the most recent. */
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);
  const [artifactTick, setArtifactTick] = React.useState(0);
  const [workspaceTick, setWorkspaceTick] = React.useState(0);
  const [workspaceSnap, setWorkspaceSnap] = React.useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [blobTick, setBlobTick] = React.useState(0);
  const [blobs, setBlobs] = React.useState<BlobInfo[]>([]);

  const bumpArtifacts = React.useCallback(() => setArtifactTick((t) => t + 1), []);
  const bumpWorkspace = React.useCallback(() => setWorkspaceTick((t) => t + 1), []);
  const bumpBlobs = React.useCallback(() => setBlobTick((t) => t + 1), []);

  /**
   * A key that changes when the settled history does, not on every flush.
   * `messages` gets a new identity every 48ms while streaming, and keying the
   * artifact scan on it meant a regex pass over every reply twenty times a
   * second. Length as well as id: self-repair splices new code into an
   * already-settled turn.
   */
  const settledKey = React.useMemo(
    () =>
      messages
        .slice(0, -1)
        .filter((m) => m.role === "assistant")
        .map((m) => `${m.id}:${m.content.length}`)
        .join(","),
    [messages],
  );

  // Finished artifacts in the transcript, with the turn that produced each. A
  // half-written page is worth previewing but must never become a version.
  const messageArtifacts = React.useMemo(() => {
    const out: { messageId: string; art: Artifact }[] = [];
    for (const m of messages.slice(0, -1)) {
      if (m.role !== "assistant") continue;
      const art = extractArtifact(m.content);
      if (art && art.complete !== false) out.push({ messageId: m.id, art });
    }
    const last = messages[messages.length - 1];
    if (last?.role === "assistant" && !streaming) {
      const art = extractArtifact(last.content);
      if (art && art.complete !== false) out.push({ messageId: last.id, art });
    }
    return out;
    // `settledKey` stands in for the array; `streaming` admits the final turn
    // once it stops moving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledKey, streaming, activeId]);

  // The artifact being written right now, so a page still streaming (or one
  // the provider truncated) has something to preview.
  const liveArtifact = React.useMemo(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return null;
    const art = extractArtifact(last.content);
    return art && art.complete === false ? art : null;
  }, [messages]);

  // The conversation's artifact records and their versions. Backfills on the
  // way: conversations from before artifact persistence have artifacts in their
  // text but no record, and would otherwise lose their earlier versions.
  React.useEffect(() => {
    let alive = true;
    if (!activeId) {
      setArtifactRecord(null);
      setStoredFiles([]);
      return;
    }
    const conversationId = activeId;
    void (async () => {
      let recs = await listArtifactsForConversation(conversationId);
      if (recs.length === 0 && messageArtifacts.length > 0) {
        for (const { messageId, art } of messageArtifacts) {
          await recordVersion({
            conversationId,
            messageId,
            path: art.path,
            kind: art.type,
            lang: art.lang,
            title: art.title,
            code: art.code,
          });
        }
        recs = await listArtifactsForConversation(conversationId);
      }
      const files: StoredFile[] = [];
      for (const rec of recs) {
        const versions = await listVersions(rec.id);
        files.push({
          path: pathOf(rec),
          record: rec,
          versions: versions.map((v) => ({
            type: v.kind,
            lang: v.lang,
            code: v.code,
            title: v.title,
            path: pathOf(rec),
            complete: true,
          })),
        });
      }
      if (!alive) return;
      setArtifactRecord(recs[0] ?? null);
      setStoredFiles(files);
    })();
    return () => {
      alive = false;
    };
    // Length, not the array: a flush makes a new array every ~48ms.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, messageArtifacts.length, artifactTick]);

  // The build workspace. Read here rather than only during a turn, because it
  // has to be right after a reload with no turn having happened.
  React.useEffect(() => {
    let alive = true;
    if (!activeId) {
      setWorkspaceSnap(EMPTY_SNAPSHOT);
      return;
    }
    void workspaceSnapshot(activeId).then((snap) => {
      if (alive) setWorkspaceSnap(snap);
    });
    return () => {
      alive = false;
    };
  }, [activeId, workspaceTick]);

  // Generated binaries, listed without their payloads.
  React.useEffect(() => {
    let alive = true;
    if (!activeId) {
      setBlobs([]);
      return;
    }
    void listBlobs(activeId)
      .then((rows) => {
        if (alive) setBlobs(rows);
      })
      .catch(() => {
        /* downloads are additive; a failed listing must not break the thread */
      });
    return () => {
      alive = false;
    };
  }, [activeId, blobTick]);

  // What the panel shows, grouped into files: storage first, the transcript as
  // the fallback where IndexedDB is unavailable, and the in-flight version.
  const artifactFiles = React.useMemo<ArtifactFile[]>(() => {
    const byPath = new Map<string, Artifact[]>();
    const add = (a: Artifact) => {
      const key = a.path || DEFAULT_PATH;
      const list = byPath.get(key);
      if (list) list.push(a);
      else byPath.set(key, [a]);
    };
    if (storedFiles.length) {
      for (const f of storedFiles) byPath.set(f.path, [...f.versions]);
    } else {
      for (const m of messageArtifacts) add(m.art);
    }
    if (liveArtifact) add(liveArtifact);
    return [...byPath.entries()].map(([path, versions]) => ({ path, versions }));
  }, [storedFiles, messageArtifacts, liveArtifact]);

  const artifactCount = React.useMemo(
    () => artifactFiles.reduce((n, f) => n + f.versions.length, 0),
    [artifactFiles],
  );

  /** The file on screen, or the newest — what the `artifact` tool edits. */
  const openArtifact = React.useMemo(() => {
    const file =
      artifactFiles.find((f) => f.path === selectedPath) ?? artifactFiles[artifactFiles.length - 1];
    return file ? { path: file.path, artifact: file.versions[file.versions.length - 1] } : null;
  }, [artifactFiles, selectedPath]);

  // Revert is scoped to the file on screen, not the conversation.
  const selectedRecord = React.useMemo(
    () =>
      storedFiles.find((f) => f.path === selectedPath)?.record ??
      storedFiles[storedFiles.length - 1]?.record ??
      artifactRecord,
    [storedFiles, selectedPath, artifactRecord],
  );
  const revert = React.useCallback(
    async (versionNumber: number) => {
      const id = selectedRecord?.id;
      if (!id) return;
      const updated = await revertToVersion(id, versionNumber);
      if (updated) {
        setArtifactTick((t) => t + 1);
        announce(`Reverted ${pathOf(updated)} to version ${versionNumber}`);
      }
    },
    [selectedRecord?.id],
  );

  // Open a build on its entry point, not on whichever file happens to be last.
  React.useEffect(() => {
    if (selectedPath || artifactFiles.length < 2) return;
    const entry = entryPathOf(artifactFiles.map((f) => f.path));
    if (entry) setSelectedPath(entry);
  }, [artifactFiles, selectedPath]);

  // Another conversation, another selection.
  React.useEffect(() => setSelectedPath(null), [activeId]);

  const produced = React.useMemo(
    () => blobs.map((b) => ({ path: b.path, size: b.size, mime: b.mime })),
    [blobs],
  );

  return {
    artifactFiles,
    artifactCount,
    openArtifact,
    selectedPath,
    setSelectedPath,
    selectedRecord,
    revert,
    /** The turn that produced the newest finished artifact. */
    lastArtifactMessageId: messageArtifacts[messageArtifacts.length - 1]?.messageId,
    workspaceSnap,
    blobs,
    produced,
    bumpArtifacts,
    bumpWorkspace,
    bumpBlobs,
  };
}
