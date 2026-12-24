"use client";

import * as React from "react";
import { History } from "lucide-react";
import { Recents } from "@/components/workbench/recents";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getModelById } from "@/lib/catalog";
import { compareRepo } from "@/lib/compare/repo";
import { compareRuntime } from "@/lib/compare/runtime";
import type { CompareSession } from "@/lib/compare/session";

/** What was compared before, behind one button. */
export function Earlier({ current, onOpen }: { current: CompareSession | null; onOpen: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [all, setAll] = React.useState<CompareSession[]>([]);
  const [q, setQ] = React.useState("");

  const read = React.useCallback(() => {
    void compareRepo().listSessions(50).then(setAll, () => {});
  }, []);
  React.useEffect(() => {
    if (open) read();
  }, [open, read, current?.updatedAt, current?.title, current?.pinned]);
  React.useEffect(() => void compareRepo().pruneSessions().catch(() => {}), []);

  const change = (id: string, patch: { title?: string; pinned?: boolean }) => {
    if (id === current?.id) return compareRuntime.updateSession(patch);
    const was = all.find((s) => s.id === id);
    if (was) void compareRepo().saveSession({ ...was, ...patch, updatedAt: patch.title ? Date.now() : was.updatedAt }).then(read, () => {});
  };

  const items = all
    .filter((s) => !s.incognito && s.title.toLowerCase().includes(q.trim().toLowerCase()))
    .map((s) => ({
      id: s.id,
      title: s.title,
      href: `/compare?session=${s.id}`,
      updatedAt: s.updatedAt,
      pinned: s.pinned,
      note: s.modelIds.map((id) => getModelById(id)?.name ?? id).join(", "),
    }));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span>
          <IconButton label="Earlier comparisons" className="size-9">
            <History />
          </IconButton>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col p-2">
        {all.length > 6 && <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a comparison" placeholder="Find a comparison" className="mb-1 h-9" />}
        <div className="min-h-0 overflow-y-auto">
          <Recents
            items={items}
            activeId={current?.id ?? null}
            noun="comparison"
            deleteNote="and all its answers are deleted from this device."
            empty={q ? "Nothing by that name." : "What you compare is kept here, on this device."}
            onOpen={(id) => {
              onOpen(id);
              setOpen(false);
            }}
            onRename={(id, title) => change(id, { title })}
            onPin={(id) => change(id, { pinned: !all.find((s) => s.id === id)?.pinned })}
            onDelete={(id) => {
              if (id === current?.id) compareRuntime.close();
              void compareRepo().deleteSession(id).then(read, () => {});
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
