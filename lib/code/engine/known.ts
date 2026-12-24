"use client";

/**
 * What a coding task knows before it looks at the code: who it works for, what
 * the project was told and given, and what Atlas remembers. The same as Chat
 * knows, and read from the same places.
 */

import { getModelById } from "@/lib/catalog";
import { asksAboutMemory, extractMemory, recallMemories } from "@/lib/chat/memory";
import { memoryNotes } from "@/lib/chat/memory-fs";
import { listMemoryFiles } from "@/lib/chat/memory-repo";
import { readProjectFiles } from "@/lib/projects/actions";
import type { ProjectText } from "@/lib/projects/files";
import { describeProject } from "@/lib/projects/knowledge";
import { useMemoryStore } from "@/lib/store/memory-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { useSettingsStore } from "@/lib/store/settings-store";

export interface Known {
  promptBlocks: string[];
  /** What the search of the project's files looks through. */
  toSearch: ProjectText[];
  /** There is something to look up in the memory, or to change in it. */
  memoryTool: boolean;
}

export async function whatIsKnown({ projectId, name, asked, modelId }: { projectId: string; name: string; asked: string; modelId: string }): Promise<Known> {
  const settings = useSettingsStore.getState();
  const blocks: string[] = [];

  // "Remember that…" in a project is about the project. Kept first, so it already counts now.
  const fact = settings.memory ? extractMemory(asked) : null;
  if (fact) {
    useProjectsStore.getState().ensure(projectId, name);
    useProjectsStore.getState().remember(projectId, fact);
  }

  const about = [
    settings.displayName.trim() && `Their name is ${settings.displayName.trim()}.`,
    settings.aboutYou.trim(),
    settings.responseGuidance.trim() && `How they want to be answered:\n${settings.responseGuidance.trim()}`,
  ];
  let memoryTool = false;
  if (settings.memory) {
    const { items, summary } = useMemoryStore.getState();
    const facts = recallMemories(items, asked, 4).map((m) => `- ${m.content}`);
    const notes = await listMemoryFiles().then(memoryNotes, () => ({ text: "", whole: true }));
    about.push(summary.trim(), facts.length ? `What you remember of them:\n${facts.join("\n")}` : "", notes.text);
    memoryTool = !notes.whole || (asksAboutMemory(asked) && !fact);
  }
  const person = about.filter(Boolean).join("\n\n");
  if (person) blocks.push(`# The person you work for\nUse this where it matters to the work, and do not mention it otherwise.\n\n${person}`);

  const record = useProjectsStore.getState().projects.find((p) => p.id === projectId);
  if (!record) return { promptBlocks: blocks, toSearch: [], memoryTool };
  const files = record.files.length ? await readProjectFiles(projectId).catch(() => []) : [];
  const described = describeProject({ name: record.name, instructions: record.instructions, notes: record.notes.map((n) => n.text), files }, asked, getModelById(modelId)?.contextWindow);
  if (described.rules) blocks.push(`# Instructions for this project\nThe person wrote these. They come before your own habits.\n\n${described.rules}`);
  if (described.files) blocks.push(`# Reference files\nGiven by the person for this project. They are beside the code and not in it: read_file does not have them.\n\n${described.files}`);
  if (fact) blocks.push(`They just asked you to remember "${fact}", and that is saved. Do not save it again.`);
  return { promptBlocks: blocks, toSearch: described.toSearch, memoryTool };
}
