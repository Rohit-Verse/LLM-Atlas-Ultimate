"use client";

import { createAgentBrowser, type AgentBrowser } from "@/lib/browser/agent";
import { isExecutable } from "@/lib/chat/artifact-sandbox";
import { entryPathOf, fileKind } from "@/lib/chat/file-kinds";
import { toRelativePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { realChrome } from "@/lib/computer/chrome";
import type { SiteAsk } from "@/lib/computer/words";
import { readPage } from "@/lib/research/client";

/** The browser Atlas uses in a chat: it opens what the chat has made. Nothing is loaded before it is used. */
export function browserOfChat(chat: string, signal: AbortSignal, prefer?: () => string | undefined, permit?: (ask: SiteAsk) => Promise<boolean>): AgentBrowser {
  return createAgentBrowser(
    chat,
    {
      files: async () => new Map((await workspaceSnapshot(chat)).files.map((f) => [toRelativePath(f.path), f.content])),
      entry(files) {
        const pages = [...files.keys()].filter((p) => isExecutable(fileKind(p).kind));
        const wanted = prefer?.();
        return wanted && pages.includes(wanted) ? wanted : (entryPathOf(pages) ?? null);
      },
      read: readPage,
      chrome: realChrome(chat, permit),
    },
    signal,
  );
}
