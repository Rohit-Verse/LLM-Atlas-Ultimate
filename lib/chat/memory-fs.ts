import {
  FS_COMMANDS,
  fsCommandSchema,
  fsDirectoryBlock,
  resolveConfinedPath,
  runFsCommand,
  type FsFile,
  type FsLimits,
  type FsResult,
  type FsStore,
} from "./fs-commands";

/**
 * The `/memories` filesystem tool (spec §4.7).
 *
 * A tiny, path-addressed document store the model edits with six commands —
 * `view`, `create`, `str_replace`, `insert`, `delete`, `rename`. Files, rather
 * than a flat list of facts, because a file gives the model somewhere to put
 * *structure*: a running list under `/memories/preferences.md` can be appended
 * to and reorganised, where the existing keyword-scored `MemoryItem[]` can only
 * grow. The two coexist: items are for short recalled facts, files are for
 * curated notes.
 *
 * The command layer itself now lives in `fs-commands.ts`, shared with the
 * `/workspace` filesystem. This module is what binds it to the memory root and
 * memory's limits. Path confinement is the security boundary of both tools, and
 * a second copy of it was the wrong way to get a second filesystem.
 *
 * Memory deliberately does NOT get `append`. Notes about a person should be
 * reviewed and rewritten, not grown without bound; unbounded appending is a
 * property the build workspace needs and this one does not.
 *
 * **Inference label:** Anthropic has published the memory tool's command names
 * and its `/memories` root, but not the exact wording of its responses, its size
 * limits, or its view formatting. Those are this implementation's own choices,
 * modelled on the text-editor tool's conventions. Not verified parity.
 */

export const MEMORY_ROOT = "/memories";

/** Hard ceilings. A runaway model must not be able to fill the user's disk. */
export const MAX_FILE_BYTES = 64 * 1024;
export const MAX_FILES = 128;

export const MEMORY_LIMITS: FsLimits = {
  root: MEMORY_ROOT,
  maxFileBytes: MAX_FILE_BYTES,
  maxFiles: MAX_FILES,
};

/** Re-exported under their historical names so existing callers are unchanged. */
export type MemoryFile = FsFile;
export type MemoryFsStore = FsStore;
export type MemoryFsResult = FsResult;

export const MEMORY_COMMANDS = FS_COMMANDS;

export function resolveMemoryPath(raw: string): { path: string } | { error: string } {
  return resolveConfinedPath(raw, MEMORY_ROOT);
}

export const memoryCommandSchema = fsCommandSchema({
  root: MEMORY_ROOT,
  maxFileBytes: MAX_FILE_BYTES,
});

export type MemoryCommand = ReturnType<typeof memoryCommandSchema.parse>;

export async function runMemoryCommand(
  input: MemoryCommand,
  store: MemoryFsStore,
): Promise<MemoryFsResult> {
  return runFsCommand(input, store, MEMORY_LIMITS);
}

/** Notes that together are no longer than this are read to the model at once. */
const READ_OUT = 2_000;

/**
 * What the model is told of its own notes. They are short, as a rule, so it
 * gets the text: with only a list of names it reads the same file over and over
 * where it should be answering. `whole` says nothing was left out.
 */
export function memoryNotes(files: MemoryFile[]): { text: string; whole: boolean } {
  const kept = files.filter((f) => f.text.trim());
  if (kept.reduce((n, f) => n + f.path.length + f.text.length, 0) > READ_OUT) return { text: memoryDirectoryBlock(files), whole: false };
  if (!kept.length) return { text: "", whole: true };
  const notes = kept
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((f) => `${f.path}:\n${f.text.trim()}`);
  return { text: `Your own notes about the person, from earlier chats (they never see these files):\n${notes.join("\n\n")}`, whole: true };
}

/**
 * Compose the model-visible index of what is in memory.
 *
 * Only paths and sizes, never contents. Progressive disclosure: the model learns
 * that `/memories/preferences.md` exists and can `view` it when a turn actually
 * calls for it, instead of paying for every remembered note on every request.
 */
export function memoryDirectoryBlock(files: MemoryFile[]): string {
  return fsDirectoryBlock(files, {
    lead:
      "Your memory directory contains these files. Use the `memory` tool to view " +
      "or edit them when the conversation calls for it:",
  });
}
