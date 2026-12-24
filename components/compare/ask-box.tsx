"use client";

import * as React from "react";
import { Check, FoldVertical, Gauge, Globe, Paperclip, Plus, RefreshCw, Telescope, VenetianMask } from "lucide-react";
import { AttachmentChip } from "@/components/chat/attachments";
import { MODEL_POPOVER, ModelList } from "@/components/catalog/model-picker";
import { BoxNotice, Chip, ComposerBox } from "@/components/conversation/composer-box";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { admitFiles, parseAttachment, rejectionAttachment, withOwnName } from "@/lib/chat/attachments";
import type { Attachment } from "@/lib/chat/types";
import type { Depth } from "@/lib/compare/types";

/** What is asked for beside the question. */
export interface Asking {
  depth: Depth;
  web: boolean;
  temporary: boolean;
  files: Attachment[];
}
export const PLAIN: Asking = { depth: "standard", web: true, temporary: false, files: [] };

const DEPTHS: { id: Depth; name: string; what: string; icon: React.ReactNode }[] = [
  { id: "quick", name: "Only the answers", what: "Fastest. Nothing is looked up or scored.", icon: <FoldVertical /> },
  { id: "standard", name: "Look up and score", what: "Sources first, then every answer is scored.", icon: <Gauge /> },
  { id: "deep", name: "Look closely", what: "More sources, longer answers. Takes minutes.", icon: <Telescope /> },
];

/** The message box of Compare: the first question, and those that follow. */
export function AskBox({
  value,
  onChange,
  onSend,
  running,
  onStop,
  asking,
  onAsking,
  following,
  again,
  onAgain,
  models,
  onToggleModel,
  cap,
  cost,
  notice,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  running: boolean;
  onStop: () => void;
  asking: Asking;
  onAsking: (patch: Partial<Asking>) => void;
  /** There is a comparison on screen, and this asks more about it. */
  following: boolean;
  /** Look things up anew for this one question. */
  again: boolean;
  onAgain: (on: boolean) => void;
  models: string[];
  onToggleModel: (id: string) => void;
  cap: number;
  /** About what it will cost, when it costs anything. */
  cost?: string;
  notice?: { text: string; actions?: { label: string; onClick: () => void }[] } | null;
  disabled?: boolean;
}) {
  const pick = React.useRef<HTMLInputElement>(null);
  const [reading, setReading] = React.useState(false);
  const files = React.useRef(asking.files);
  files.current = asking.files;

  const add = async (list: File[]) => {
    const { accepted, rejected } = admitFiles(files.current.length, list);
    const put = (a: Attachment) => {
      files.current = [...files.current, withOwnName(a, files.current)];
      onAsking({ files: files.current });
    };
    rejected.forEach((r) => put(rejectionAttachment(r.name, r.reason)));
    setReading(true);
    try {
      for (const f of accepted) {
        const read = await parseAttachment(f);
        // The models share one text to answer from, and a picture has none.
        put(read.text ? read : { ...read, failed: true, text: `${read.name} has no text in it, so it cannot be compared. Ask about it in Chat.` });
      }
    } finally {
      setReading(false);
    }
  };

  const depth = DEPTHS.find((d) => d.id === asking.depth)!;
  const chips = [
    ...asking.files.map((a) => <AttachmentChip key={a.id} att={a} onRemove={() => onAsking({ files: asking.files.filter((x) => x.id !== a.id) })} />),
    reading && (
      <Chip key="reading" busy>
        Reading the file
      </Chip>
    ),
    !following && asking.temporary && (
      <Chip key="temporary" icon={<VenetianMask />} onRemove={() => onAsking({ temporary: false })} removeLabel="Keep this comparison">
        Not saved
      </Chip>
    ),
    !following && asking.depth !== "standard" && (
      <Chip key="depth" icon={depth.icon} onRemove={() => onAsking({ depth: "standard" })} removeLabel={`Turn “${depth.name}” off`}>
        {depth.name}
      </Chip>
    ),
    !following && !asking.web && asking.depth !== "quick" && (
      <Chip key="web" icon={<Globe />} onRemove={() => onAsking({ web: true })} removeLabel="Use the web again">
        No web
      </Chip>
    ),
    following && again && (
      <Chip key="again" icon={<RefreshCw />} onRemove={() => onAgain(false)} removeLabel="Use the sources it has">
        New sources
      </Chip>
    ),
  ].filter(Boolean);

  return (
    <>
      <input
        ref={pick}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (list.length) void add(list);
        }}
      />
      <ComposerBox
        value={value}
        onChange={onChange}
        onSend={onSend}
        running={running}
        onStop={onStop}
        disabled={disabled}
        hold={reading ? "Reading the file" : running ? "Wait for the answers, or stop them" : undefined}
        placeholder={following ? "Ask them all a follow-up" : "Ask every model the same thing"}
        label="Question"
        tone={asking.temporary ? "private" : "default"}
        onFiles={following ? undefined : (f) => void add(f)}
        notice={notice && <BoxNotice actions={notice.actions}>{notice.text}</BoxNotice>}
        chips={chips.length > 0 && chips}
        left={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <span>
                <IconButton label="Add files and more" side="top" className="size-9 rounded-full">
                  <Plus className="!size-[18px]" />
                </IconButton>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
              {following ? (
                <DropdownMenuCheckboxItem checked={again} onCheckedChange={onAgain}>
                  Look things up again
                </DropdownMenuCheckboxItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => pick.current?.click()}>
                    <Paperclip /> Add files
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {DEPTHS.map((d) => (
                    <DropdownMenuItem key={d.id} onSelect={() => onAsking({ depth: d.id })} className="items-start">
                      <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{d.icon}</span>
                      <span className="min-w-0 flex-1">
                        {d.name}
                        <span className="block text-xs text-muted-foreground">{d.what}</span>
                      </span>
                      {d.id === asking.depth && <Check aria-label="In use" className="mt-0.5" />}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem checked={asking.web} disabled={asking.depth === "quick"} onCheckedChange={(web) => onAsking({ web })}>
                    Use the web
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem checked={asking.temporary} onCheckedChange={(temporary) => onAsking({ temporary })}>
                    Do not save this one
                  </DropdownMenuCheckboxItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        }
        right={
          <>
            {cost && <span className="tnum hidden px-1 text-xs text-muted-foreground sm:inline">{cost}</span>}
            {following && (
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={running}
                    className="h-9 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground disabled:opacity-50 data-[state=open]:bg-surface-2"
                  >
                    {models.length} {models.length === 1 ? "model" : "models"}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className={MODEL_POPOVER}>
                  <ModelList selected={models} onPick={onToggleModel} />
                  {models.length >= cap && <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">That is as many as fit. Take one out to add another.</p>}
                </PopoverContent>
              </Popover>
            )}
          </>
        }
      />
    </>
  );
}
