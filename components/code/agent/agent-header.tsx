"use client";

import * as React from "react";
import { ArrowRightLeft, Check, History, Loader2, MessagesSquare, Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { AtlasMark } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConfigDialog } from "@/components/code/config-dialog";
import { useCodeStore } from "@/lib/store/code-store";
import type { CodeSessionMeta } from "@/lib/code/sessions";
import { cn, timeAgo } from "@/lib/utils";

/** Status, checkpoints (rewind), conversations, settings. */
export function AgentHeader() {
  const status = useCodeStore((s) => s.status);
  const bootNote = useCodeStore((s) => s.bootNote);
  const running = useCodeStore((s) => s.running);
  const hasTrace = useCodeStore((s) => s.trace.length > 0);
  const [configOpen, setConfigOpen] = React.useState(false);
  const store = useCodeStore.getState();
  const ready = status === "ready" || status === "fallback";

  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-action text-action-foreground">
        <AtlasMark size={16} />
      </span>
      <div className="min-w-0 leading-tight">
        <p className="text-sm font-semibold">Agent</p>
        <p className="truncate text-2xs text-muted-foreground" title={bootNote}>
          {status === "booting" && "Starting the workspace…"}
          {ready && bootNote}
          {status === "error" && `Could not start: ${bootNote}`}
          {status === "missing" && bootNote}
          {status === "idle" && "Starting…"}
        </p>
      </div>
      <div className="ml-auto flex items-center gap-1">
        {running ? (
          <Badge variant="primary">
            <Loader2 className="size-3 animate-spin" /> working
          </Badge>
        ) : status === "booting" ? (
          <Badge variant="outline">
            <Loader2 className="size-3 animate-spin" /> starting
          </Badge>
        ) : status === "fallback" ? (
          <Badge variant="outline" className="text-amber">
            limited
          </Badge>
        ) : ready ? (
          <Badge variant="success">
            <Check className="size-3" /> ready
          </Badge>
        ) : null}
        <CheckpointsMenu />
        <SessionsMenu />
        <HeaderButton title="Agent settings: permissions, hooks, agents, checks and review" onClick={() => setConfigOpen(true)}>
          <Settings2 className="size-4" />
        </HeaderButton>
        {hasTrace && !running && (
          <>
            <HeaderButton
              title="Hand off: start fresh, seeded with a resume brief (also copied)"
              onClick={() => {
                const brief = store.handoff();
                navigator.clipboard?.writeText(brief).catch(() => {});
              }}
            >
              <ArrowRightLeft className="size-4" />
            </HeaderButton>
            <HeaderButton title="New conversation (files untouched)" onClick={store.clearConversation}>
              <Trash2 className="size-4" />
            </HeaderButton>
          </>
        )}
      </div>
      <ConfigDialog open={configOpen} onOpenChange={setConfigOpen} />
    </div>
  );
}

const HeaderButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(function HeaderButton(
  { children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      {...rest}
      aria-label={rest["aria-label"] ?? rest.title}
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
    >
      {children}
    </button>
  );
});

function CheckpointsMenu() {
  const checkpoints = useCodeStore((s) => s.checkpoints);
  const sessionId = useCodeStore((s) => s.sessionId);
  const trace = useCodeStore((s) => s.trace);
  const running = useCodeStore((s) => s.running);
  const [open, setOpen] = React.useState(false);
  if (!checkpoints.length) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <HeaderButton title="Checkpoints: rewind code or conversation" aria-label="Checkpoints">
          <History className="size-4" />
        </HeaderButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        <p className="mb-1 px-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">Rewind to before…</p>
        <p className="mb-1.5 px-1 text-2xs text-muted-foreground">A checkpoint is taken at the start of every turn.</p>
        <div className="max-h-72 space-y-0.5 overflow-y-auto">
          {checkpoints.map((cp) => {
            const inChat = (!cp.sessionId || cp.sessionId === sessionId) && trace.some((e) => e.id === cp.turnId);
            const go = (what: "code" | "conversation" | "both") => {
              void useCodeStore.getState().rewind(cp.id, what);
              setOpen(false);
            };
            return (
              <div key={cp.id} className="rounded-lg px-2 py-1.5 hover:bg-surface-2/60">
                <p className="truncate text-xs">{cp.label}</p>
                <div className="mt-1 flex items-center gap-1">
                  <span className="mr-auto text-2xs text-muted-foreground">{timeAgo(cp.ts)}</span>
                  <RewindButton disabled={running} onClick={() => go("code")} title="Put the files back as they were">
                    Code
                  </RewindButton>
                  {inChat && (
                    <>
                      <RewindButton disabled={running} onClick={() => go("conversation")} title="Cut the conversation back; files stay">
                        Chat
                      </RewindButton>
                      <RewindButton disabled={running} onClick={() => go("both")} title="Files and conversation">
                        Both
                      </RewindButton>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RewindButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className="rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-action/40 hover:text-foreground disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function SessionsMenu() {
  const sessions = useCodeStore((s) => s.sessions);
  const sessionId = useCodeStore((s) => s.sessionId);
  const running = useCodeStore((s) => s.running);
  const [open, setOpen] = React.useState(false);
  const store = useCodeStore.getState();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <HeaderButton title="Conversations in this project" aria-label="Conversations">
          <MessagesSquare className="size-4" />
        </HeaderButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2">
        <div className="mb-1.5 flex items-center justify-between px-1">
          <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">Conversations</p>
          <button
            disabled={running}
            onClick={() => {
              store.clearConversation();
              setOpen(false);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-action/40 hover:text-foreground disabled:opacity-40"
          >
            <Plus className="size-3" /> New
          </button>
        </div>
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {sessions.length === 0 && (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">None yet. Conversations save automatically after each turn.</p>
          )}
          {sessions.map((s) => (
            <SessionRow
              key={s.id}
              session={s}
              active={s.id === sessionId}
              disabled={running}
              onOpen={() => {
                void store.openSession(s.id);
                setOpen(false);
              }}
              onRename={(name) => store.renameSession(s.id, name)}
              onDelete={() => store.deleteSession(s.id)}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SessionRow({
  session,
  active,
  disabled,
  onOpen,
  onRename,
  onDelete,
}: {
  session: CodeSessionMeta;
  active: boolean;
  disabled?: boolean;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(session.name);

  if (editing) {
    return (
      <div className="px-2 py-1">
        <input
          autoFocus
          value={name}
          aria-label="Conversation name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onRename(name);
              setEditing(false);
            }
            if (e.key === "Escape") setEditing(false);
          }}
          onBlur={() => setEditing(false)}
          className="h-6 w-full rounded border border-border bg-surface px-1.5 text-xs outline-none focus:border-action/40"
        />
      </div>
    );
  }

  return (
    <div className={cn("group flex items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-surface-2/60", active && "bg-surface-2/60")}>
      <button disabled={disabled} onClick={onOpen} className="min-w-0 flex-1 text-left disabled:opacity-60">
        <p className="truncate text-xs">{session.name}</p>
        <p className="text-2xs text-muted-foreground">{timeAgo(session.updatedAt)}</p>
      </button>
      <button
        title="Rename"
        aria-label="Rename conversation"
        onClick={() => {
          setName(session.name);
          setEditing(true);
        }}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-surface-3 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Pencil className="size-3" />
      </button>
      <button
        title="Delete conversation"
        aria-label="Delete conversation"
        onClick={onDelete}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-surface-3 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Trash2 className="size-3" />
      </button>
    </div>
  );
}
