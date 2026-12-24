"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { usePlaygroundStore } from "@/lib/store/playground-store";
import { usePromptStore } from "@/lib/store/prompt-store";
import { timeAgo } from "@/lib/utils";

function NameIt({ label, onSave }: { label: string; onSave: (name: string) => void }) {
  const [name, setName] = React.useState("");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave(name.trim());
        setName("");
      }}
    >
      <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={label} placeholder={label} />
      <Button type="submit" disabled={!name.trim()}>
        Save
      </Button>
    </form>
  );
}

/** Everything on the left of the page, under a name. */
export function Setups() {
  const { presets, saveAsPreset, applyPreset, deletePreset } = usePlaygroundStore();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          Saved setups
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <NameIt label="Name for what is here now" onSave={(n) => void saveAsPreset(n)} />
        {presets.length > 0 && (
          <ul className="mt-2 max-h-72 overflow-y-auto">
            {presets.map((p) => (
              <li key={p.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    applyPreset(p.id);
                    setOpen(false);
                  }}
                  className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <span className="block truncate text-sm">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {p.config.models.length === 1 ? "1 model" : `${p.config.models.length} models`}, {timeAgo(p.updatedAt)}
                  </span>
                </button>
                <IconButton label={`Delete ${p.name}`} onClick={() => void deletePreset(p.id)}>
                  <Trash2 />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The message, into the prompts that `/` offers everywhere. */
export function SavePrompt({ body }: { body: string }) {
  const add = usePromptStore((s) => s.add);
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" disabled={!body.trim()}>
          Save as a prompt
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <NameIt
          label="Name of the prompt"
          onSave={(title) => {
            add({ id: `pg-${Date.now().toString(36)}`, title, tags: ["playground"], body });
            setOpen(false);
            toast("Saved. Type / in any message box to use it");
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
