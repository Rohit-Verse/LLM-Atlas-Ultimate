"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { useChatStore } from "@/lib/store/chat-store";
import { useMemoryStore } from "@/lib/store/memory-store";
import { useProjectsStore } from "@/lib/store/projects-store";

/**
 * Facts the model thinks are worth remembering, offered under the reply.
 *
 * Nothing is remembered until Save. A dismissed or saved fact leaves the list,
 * and the change is written to the message, so a reload does not offer it again.
 */
export function MemoryProposals({ messageId, facts }: { messageId: string; facts: string[] }) {
  const projectId = useChatStore((s) => s.conversations.find((c) => c.id === s.activeId)?.projectId);
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId));
  const settle = (fact: string) => {
    const store = useChatStore.getState();
    const rest = facts.filter((f) => f !== fact);
    store.patchMessage(messageId, { memoryProposals: rest.length ? rest : undefined });
    void store.persistMessage(messageId);
  };

  return (
    <ul className="my-3 divide-y divide-border rounded-xl border border-border text-sm" aria-label="Worth remembering?">
      {facts.map((fact) => (
        <li key={fact} className="flex items-center gap-2 py-1 pl-3.5 pr-1.5">
          <span className="min-w-0 flex-1 py-1">
            <span className="text-muted-foreground">Worth remembering?</span> {fact}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (project) useProjectsStore.getState().remember(project.id, fact);
              else useMemoryStore.getState().add(fact, "auto");
              settle(fact);
              toast(project ? `Atlas will remember that in ${project.name}` : "Saved to memory");
            }}
          >
            Save
          </Button>
          <IconButton label="No, thanks" side="top" onClick={() => settle(fact)}>
            <X />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}
