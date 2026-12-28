"use client";

/**
 * One reply: the work that led to it and what that found, what it says, what
 * it made, and what can be done with it.
 */

import * as React from "react";
import { BookmarkMinus, BookmarkPlus, GitFork, MoreHorizontal, RefreshCw, Scale, Volume2, VolumeX } from "lucide-react";
import { GeneratedImages } from "@/components/chat/attachments";
import { AnswerCards, CardNextSteps } from "@/components/chat/blocks";
import { Council } from "@/components/chat/council";
import { FileChips } from "@/components/chat/file-chips";
import { MadeCard } from "@/components/chat/made-card";
import { HandoffCard } from "@/components/handoff/handoff-card";
import { MemoryProposals } from "@/components/chat/memory-proposals";
import { Sources } from "@/components/chat/sources";
import { UsedLine } from "@/components/chat/used";
import { NothingWritten, stoppedAt, Unfinished } from "@/components/chat/unfinished";
import { MODEL_POPOVER, ModelList } from "@/components/catalog/model-picker";
import { CopyButton, Versions } from "@/components/conversation/message";
import { Steps } from "@/components/conversation/steps";
import { Markdown, StreamingMarkdown } from "@/components/markdown";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { getModelById } from "@/lib/catalog";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { formatUsd } from "@/lib/chat/cost";
import { paidUsd } from "@/lib/chat/paid";
import { replyView } from "@/lib/chat/reply-view";
import { BY_PERSON } from "@/lib/chat/told";
import type { ChatMessage } from "@/lib/chat/types";
import type { useTTS } from "@/lib/hooks/use-speech";
import { useSettingsStore } from "@/lib/store/settings-store";
import { cn } from "@/lib/utils";

/** What can be done with a reply. The screen provides it, and it holds still while an answer is written. */
export interface ReplyActions {
  /** Nothing is running, so the conversation can be changed. */
  canAct: boolean;
  edit: (id: string, text: string) => void;
  regenerate: (id: string, modelId?: string) => void;
  secondOpinion: (id: string, modelId: string) => void;
  /** Carry on a reply that was cut off, or that stopped at a limit. */
  carryOn: (id: string) => void;
  pin: (id: string, pinned: boolean) => void;
  /** Into a new chat, with everything up to here. */
  fork: (id: string) => void;
  version: (id: string, dir: -1 | 1) => void;
  /** A file it made, beside the conversation, as that reply left it. */
  openMade: (path: string, messageId: string) => void;
  openSettings: () => void;
  tts: ReturnType<typeof useTTS>;
}
const Context = React.createContext<ReplyActions | null>(null);
export const ReplyActionsProvider = Context.Provider;
export function useReplyActions(): ReplyActions {
  const actions = React.useContext(Context);
  if (!actions) throw new Error("A reply outside ReplyActionsProvider");
  return actions;
}

/** Use it where `useCatalogSnapshot()` is read, so that a list that arrives later gives the name. */
export const modelLabel = (id: string | undefined) => (id ? (getModelById(id)?.name ?? id) : "Atlas");

export const Reply = React.memo(function Reply({
  message: m,
  conversationId,
  live,
  newest,
  index,
  count,
  output,
}: {
  message: ChatMessage;
  conversationId: string | null;
  /** It is being written. */
  live: boolean;
  /** The last in the conversation: what can be done with it is always in sight. */
  newest: boolean;
  /** Which of how many versions. */
  index: number;
  count: number;
  /** What running tools have printed, by call id. */
  output?: Record<string, string>;
}) {
  const act = useReplyActions();
  const detailed = useSettingsStore((s) => s.detailedActivity);
  const view = React.useMemo(() => replyView(m, output, live), [m, output, live]);
  const images = (m.attachments ?? []).filter((a) => a.generated && a.dataUrl);
  const answering = !!view.answer.trim();
  const carryOn = newest ? [{ label: "Carry on", onClick: () => act.carryOn(m.id), disabled: !act.canAct }] : [];
  const tryAgain = newest ? [{ label: "Try again", onClick: () => act.regenerate(m.id), disabled: !act.canAct }] : [];
  const stopped = m.stoppedBy ? stoppedAt(m.stopReason ?? "") : null;
  const nothing = !view.blocks.length && !answering && !view.made.length && !images.length && !m.producedFiles?.length && !m.handoff;

  return (
    <div className="group/reply">
      {m.secondOpinionOf && (
        <p className="mb-1 flex items-center gap-2 text-sm text-muted-foreground">
          <Scale className="size-4" aria-hidden /> A second opinion from {modelLabel(m.model)}
        </p>
      )}
      {/* Who really answered, or without what. It is true of all of it, so it is said first. */}
      {[m.recoveryNote, m.capabilityNote].map((t) => t && <Steps key={t} steps={[{ kind: "note", id: t, tone: "info", text: t }]} />)}

      {!!m.council?.length && <Council answers={m.council} live={live && !answering && !view.blocks.length} />}

      {view.blocks.map((b, i) =>
        b.kind === "cards" ? (
          <AnswerCards key={b.id} cards={b.cards} />
        ) : b.kind === "steps" ? (
          <Steps key={b.id} steps={b.steps} live={live && !view.begun && i === view.blocks.length - 1} startOpen={detailed} />
        ) : (
          <div key={b.id} className="prose-atlas my-2 text-body">
            <Markdown citations={m.sources}>{b.text}</Markdown>
          </div>
        ),
      )}

      {m.handoff && <HandoffCard message={m} chatId={conversationId} />}
      {images.length > 0 && <GeneratedImages images={images} />}
      {answering && (
        <div className="prose-atlas my-2 text-body">
          {live ? <StreamingMarkdown citations={m.sources}>{view.answer}</StreamingMarkdown> : <Markdown citations={m.sources}>{view.answer}</Markdown>}
        </div>
      )}

      {view.made.length > 0 && <MadeCard message={m} paths={view.made} live={live} onOpen={(path) => act.openMade(path, m.id)} />}
      {conversationId && !!m.producedFiles?.length && <FileChips conversationId={conversationId} files={m.producedFiles} onOpen={(path) => act.openMade(path, m.id)} />}
      {!live && !!m.sources?.length && <Sources sources={m.sources} note={m.sourceNote} />}
      {!live && m.used && !view.failure && <UsedLine used={m.used} />}

      {!live && (
        <>
          {view.failure !== undefined ? (
            <Unfinished bad actions={tryAgain}>
              {view.failure}
            </Unfinished>
          ) : m.cutShort ? (
            <Unfinished bad actions={carryOn}>
              This reply stopped before it was finished. {m.cutShort}
            </Unfinished>
          ) : m.stopReason === BY_PERSON && !nothing ? (
            <Unfinished wanted actions={carryOn}>
              You stopped this reply.
            </Unfinished>
          ) : m.streamState === "streaming" ? (
            <Unfinished actions={carryOn}>This reply was cut off when the page closed.</Unfinished>
          ) : m.truncated ? (
            <Unfinished actions={carryOn}>This reply reached the longest its model can write at once.</Unfinished>
          ) : stopped ? (
            <Unfinished
              actions={[
                ...(stopped.canCarryOn ? carryOn : tryAgain),
                ...(stopped.isLimit ? [{ label: "Change the limit", onClick: act.openSettings }] : []),
              ]}
            >
              {m.stoppedBy}
            </Unfinished>
          ) : (
            nothing && <NothingWritten onRetry={newest ? () => act.regenerate(m.id) : undefined} disabled={!act.canAct} />
          )}
          {!!m.memoryProposals?.length && <MemoryProposals messageId={m.id} facts={m.memoryProposals} />}
          {newest && act.canAct && !view.failure && <CardNextSteps cards={view.cards} />}
          {m.handoff?.state !== "working" && <Actions message={m} text={view.answer || m.content} newest={newest} index={index} count={count} failed={view.failure !== undefined || nothing} />}
        </>
      )}
    </div>
  );
});

/** Nothing is chosen yet: the point is to pick another one. */
const NONE: string[] = [];

function Actions({ message: m, text, newest, index, count, failed }: { message: ChatMessage; text: string; newest: boolean; index: number; count: number; failed: boolean }) {
  useCatalogSnapshot();
  const act = useReplyActions();
  /** A model is being picked, and this is what for. */
  const [picking, setPicking] = React.useState<"again" | "opinion" | null>(null);
  // The menu fades out and only then hands the focus back to its button, which
  // would close a list that is already open. So the list opens at that moment.
  const next = React.useRef<"again" | "opinion" | null>(null);
  const pick = (what: "again" | "opinion") => void (next.current = what);
  const reading = act.tts.speakingId === m.id;
  const cost = m.costUsd ?? paidUsd(m.model, m.promptTokens, m.completionTokens, m.imageTokens);
  const used = [
    m.promptTokens != null && `${m.promptTokens.toLocaleString("en-US")} tokens in`,
    m.completionTokens != null && `${m.completionTokens.toLocaleString("en-US")} out`,
    cost > 0 && formatUsd(cost),
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "-ml-2 mt-1 flex h-9 items-center gap-0.5 transition-opacity focus-within:opacity-100 has-[[data-state=open]]:opacity-100 sm:h-8",
        !newest && "sm:opacity-0 sm:group-hover/reply:opacity-100",
      )}
    >
      {count > 1 && <Versions index={index} count={count} onStep={(d) => act.version(m.id, d)} />}
      {!failed && <CopyButton text={text} label="Copy" />}
      {!failed && act.tts.supported && (
        <IconButton label={reading ? "Stop reading" : "Read aloud"} on={reading || undefined} onClick={() => act.tts.toggle(m.id, text)}>
          {reading ? <VolumeX /> : <Volume2 />}
        </IconButton>
      )}
      {/* What was done in Code is gone on with there. */}
      {!m.handoff && (
        <IconButton label="Try again" disabled={!act.canAct} onClick={() => act.regenerate(m.id)}>
          <RefreshCw />
        </IconButton>
      )}
      <Popover open={!!picking} onOpenChange={(o) => !o && setPicking(null)}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            <span>
              <DropdownMenuTrigger asChild>
                <IconButton label="More">
                  <MoreHorizontal />
                </IconButton>
              </DropdownMenuTrigger>
            </span>
          </PopoverAnchor>
          <DropdownMenuContent
            align="start"
            className="w-64"
            onCloseAutoFocus={(e) => {
              if (!next.current) return;
              e.preventDefault();
              setPicking(next.current);
              next.current = null;
            }}
          >
            {!m.handoff && (
              <DropdownMenuItem disabled={!act.canAct} onSelect={() => pick("again")}>
                <RefreshCw /> Try another model
              </DropdownMenuItem>
            )}
            {!failed && (
              <>
                {!m.handoff && (
                  <>
                    <DropdownMenuItem disabled={!act.canAct} onSelect={() => pick("opinion")}>
                      <Scale /> Get a second opinion
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onSelect={() => act.pin(m.id, !m.pinned)}>
                  {m.pinned ? <BookmarkMinus /> : <BookmarkPlus />} {m.pinned ? "Remove the bookmark" : "Bookmark this reply"}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!act.canAct} onSelect={() => act.fork(m.id)}>
                  <GitFork /> Continue in a new chat
                </DropdownMenuItem>
              </>
            )}
            {used.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="tnum font-normal text-muted-foreground">{used.join(", ")}</DropdownMenuLabel>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <PopoverContent align="start" className={MODEL_POPOVER}>
          <ModelList
            selected={NONE}
            placeholder={picking === "opinion" ? "Who should check this answer?" : "Who should try?"}
            onPick={(id) => (picking === "opinion" ? act.secondOpinion(m.id, id) : act.regenerate(m.id, id))}
            onAfterPick={() => setPicking(null)}
          />
        </PopoverContent>
      </Popover>
      {m.pinned && <BookmarkPlus className="ml-1 size-3.5 shrink-0 text-action" aria-label="Bookmarked" />}
      {m.model && !m.secondOpinionOf && !(m.error && !m.parts?.length) && <span className="ml-1.5 min-w-0 truncate text-2xs text-muted-foreground">Answered by {modelLabel(m.model)}</span>}
    </div>
  );
}
