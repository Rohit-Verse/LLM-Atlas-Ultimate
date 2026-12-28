"use client";

import * as React from "react";
import { AtSign, Check, ChevronDown, FileText, Hand, ListChecks, MessageSquareText, MousePointerClick, Paperclip, Pencil, Plus, Settings2, SlashSquare, Zap } from "lucide-react";
import { ModelPicker } from "@/components/catalog/model-picker";
import { usePromptOffers } from "@/components/conversation/prompt-offers";
import { BoxNotice, Chip, ComposerBox, type Completion } from "@/components/conversation/composer-box";
import { IconButton } from "@/components/ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { firstPickable } from "@/lib/catalog/picker";
import { defaultAgentModel } from "@/lib/catalog/defaults";
import { PERMISSION_MODES, type PermissionMode } from "@/lib/code/engine/permissions";
import { TASK_TEMPLATES } from "@/lib/engine/templates";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useOnline } from "@/lib/hooks/use-online";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { CODE_COMMANDS, useCodeStore } from "@/lib/store/code-store";
import { cn } from "@/lib/utils";
import type { PointedAt } from "@/lib/workbench/context";

const NOT_NOW = () => {};
const COMMANDS = [...CODE_COMMANDS, ...TASK_TEMPLATES].map((c) => ({ command: c.command, description: c.description }));

/** Pick a model that can do this kind of work, once what the person chose before has been read back. */
function useDefaultModel() {
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();
  React.useEffect(() => {
    const apply = () => {
      const { modelId, setModelId } = useCodeStore.getState();
      const pick = firstPickable(env, [modelId, defaultAgentModel()].filter(Boolean), { tools: true });
      if (pick && pick !== modelId) setModelId(pick);
      else if (!pick && !modelId) setModelId(defaultAgentModel());
    };
    const p = (useCodeStore as unknown as { persist?: { hasHydrated: () => boolean; onFinishHydration: (fn: () => void) => () => void } }).persist;
    if (!p || p.hasHydrated()) return apply();
    return p.onFinishHydration(apply);
  }, [snapshot, env]);
}

/**
 * Code's message box: `/` for commands, `@` for the project's files, how much
 * it may do without asking, and the model. The same on the home page, where
 * there is no project open yet, and inside a task.
 */
export function CodeComposer({
  value,
  onChange,
  onSend,
  onFiles,
  files,
  onRemoveFile,
  points = [],
  onRemovePoint,
  running = false,
  onStop,
  disabled,
  placeholder,
  paths,
  left,
  onSettings,
  focusKey,
  onComputer,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onFiles: (files: File[]) => void;
  files: File[];
  onRemoveFile: (i: number) => void;
  /** What was pointed at in a pane, for this message. */
  points?: readonly PointedAt[];
  onRemovePoint?: (id: string) => void;
  running?: boolean;
  onStop?: () => void;
  disabled?: boolean;
  placeholder: string;
  /** Files \`@\` can name. Empty where no project is open. */
  paths: readonly string[];
  /** Beside the "+", e.g. which project. */
  left?: React.ReactNode;
  onSettings?: () => void;
  focusKey?: string | number;
  /** The project is a folder on the person's own computer. */
  onComputer?: boolean;
}) {
  useDefaultModel();
  const online = useOnline();
  const modelId = useCodeStore((s) => s.modelId);
  const setModelId = useCodeStore((s) => s.setModelId);
  const pick = React.useRef<HTMLInputElement>(null);
  const prompts = usePromptOffers();

  const complete = React.useCallback(
    (text: string, caret: number): { from: number; items: Completion[] } | null => {
      const before = text.slice(0, caret);
      const slash = /^\s*(\/[^\n/]{0,40})$/.exec(before);
      if (slash) {
        const q = slash[1].toLowerCase();
        return {
          from: caret - slash[1].length,
          items: [
            ...COMMANDS.filter((c) => c.command.startsWith(q)).map((c) => ({ id: c.command, label: c.command, hint: c.description })),
            ...prompts.filter((p) => p.label.toLowerCase().includes(q.slice(1))),
          ],
        };
      }
      const at = /(^|\s)@([\w./-]*)$/.exec(before);
      if (!at || !paths.length) return null;
      const q = at[2].toLowerCase();
      const name = (p: string) => p.slice(p.lastIndexOf("/") + 1).toLowerCase();
      return {
        from: caret - at[2].length - 1,
        // A file whose own name starts with it before one that only contains it somewhere.
        items: paths
          .filter((p) => p.toLowerCase().includes(q))
          .sort((a, b) => Number(name(b).startsWith(q)) - Number(name(a).startsWith(q)) || a.length - b.length)
          .slice(0, 8)
          .map((p) => ({ id: p, label: p.slice(p.lastIndexOf("/") + 1), hint: p.includes("/") ? p : undefined, icon: <FileText />, insert: `@${p}` })),
      };
    },
    [paths, prompts],
  );

  const add = (text: string) => onChange(value && !/\s$/.test(value) ? `${value} ${text}` : value + text);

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
          if (list.length) onFiles(list);
        }}
      />
      <ComposerBox
        value={value}
        onChange={onChange}
        // What was written stays in the box.
        onSend={online ? onSend : NOT_NOW}
        notice={!online && <BoxNotice>You are offline. What you write stays here until you are back.</BoxNotice>}
        running={running}
        onStop={onStop}
        disabled={disabled}
        placeholder={placeholder}
        label="Message"
        complete={complete}
        onFiles={onFiles}
        focusKey={focusKey}
        hasExtras={files.length > 0 || points.some((p) => p.comment)}
        chips={
          files.length + points.length > 0 && (
            <>
              {points.map((p) => (
                <Chip key={p.id} icon={p.comment ? <MessageSquareText /> : <MousePointerClick />} title={p.text} onRemove={() => onRemovePoint?.(p.id)} removeLabel={`Remove ${p.label}`}>
                  {p.label}
                </Chip>
              ))}
              {files.map((f, i) => (
                <Chip key={`${f.name}:${i}`} icon={<Paperclip />} onRemove={() => onRemoveFile(i)} removeLabel={`Remove ${f.name}`}>
                  {f.name}
                </Chip>
              ))}
            </>
          )
        }
        left={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Add files and more" side="top" className="size-9 rounded-full">
                  <Plus className="!size-[18px]" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-60">
                <DropdownMenuItem onSelect={() => pick.current?.click()}>
                  <Paperclip /> Add files
                </DropdownMenuItem>
                {paths.length > 0 && (
                  <DropdownMenuItem onSelect={() => add("@")}>
                    <AtSign /> Mention a file
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem disabled={!!value.trim()} onSelect={() => onChange("/")}>
                  <SlashSquare /> Commands
                </DropdownMenuItem>
                {onSettings && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={onSettings}>
                      <Settings2 /> Permissions, checks and more
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {left}
            <ModeMenu onComputer={onComputer} />
          </>
        }
        right={
          <ModelPicker
            quiet
            value={modelId}
            placeholder="Model"
            onChange={setModelId}
            require={{ tools: true }}
            disabled={running}
            align="end"
            className="max-w-[8.5rem] sm:max-w-[min(13rem,30cqw)]"
          />
        }
      />
    </>
  );
}

/** Where there is no room for the word, as on a phone. */
const MODE_ICONS: Record<PermissionMode, typeof Hand> = { ask: Hand, acceptEdits: Pencil, plan: ListChecks, auto: Zap };

/** How much it may do without asking. */
function ModeMenu({ onComputer }: { onComputer?: boolean }) {
  const mode = useCodeStore((s) => s.mode);
  const setMode = useCodeStore((s) => s.setMode);
  const now = PERMISSION_MODES.find((m) => m.id === mode) ?? PERMISSION_MODES[1];
  const Icon = MODE_ICONS[now.id as PermissionMode];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Mode: ${now.label}`}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2",
            mode === "plan" && "text-action hover:text-action",
          )}
        >
          <Icon className="hidden size-4 [@container(max-width:27rem)]:block" aria-hidden />
          <span className="[@container(max-width:27rem)]:hidden">{now.label}</span>
          <ChevronDown className="size-3.5 [@container(max-width:27rem)]:hidden" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-72">
        {PERMISSION_MODES.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => setMode(m.id as PermissionMode)} className="items-start py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{m.label}</span>
              <span className="block text-xs text-muted-foreground">{(onComputer && m.onComputer) || m.hint}</span>
            </span>
            {m.id === mode && <Check className="mt-0.5" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
