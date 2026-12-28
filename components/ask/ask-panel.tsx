"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Maximize2, SquarePen, X } from "lucide-react";
import { ChatComposer } from "@/components/chat/composer";
import { useConversation, useReplyActions, useVoiceRunner, lastAsked } from "@/components/chat/hooks/use-conversation";
import { ReplyActionsProvider } from "@/components/chat/reply";
import { ChatThread } from "@/components/chat/thread";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { ThreadActionsProvider, type ThreadActions } from "@/components/conversation/actions";
import { Suggestion, Thread } from "@/components/conversation/thread";
import { IconButton } from "@/components/ui/icon-button";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceStore } from "@/lib/agent/surface-context";
import { describePage, ideasFor } from "@/lib/ask/page";
import { useChatStore } from "@/lib/store/chat-store";
import { usePanels } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";

const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), { ssr: false });

/** The chat that was last held here. It goes on beside the next page. */
let held: string | null = null;

/** Read when something is asked, so it is the page as it is then. */
const readPage = () => {
  const el = document.querySelector<HTMLElement>("[data-page-scroll]");
  if (!el) return "";
  const picked = window.getSelection();
  return describePage({
    context: useSurfaceStore.getState().context,
    pathname: window.location.pathname,
    title: document.title,
    text: el.innerText,
    selected: picked?.anchorNode && el.contains(picked.anchorNode) ? picked.toString() : undefined,
  });
};

/** A chat like any other, kept with the others, that knows the page beside it. */
export function AskPanel() {
  const c = useConversation({ page: readPage });
  const { activeId, chat, empty, newChat, say, fill } = c;
  const pathname = usePathname();
  const { go } = useGo();
  const close = () => usePanels.getState().setAsk(false);
  const voice = usePanels((s) => s.voice);
  const setVoice = usePanels((s) => s.setVoice);
  const runner = useVoiceRunner(c);
  const setModel = useUIStore((s) => s.setActiveModel);

  // Not into the chat that was open in Chat: that one is about something else.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    let current = true;
    const s = useChatStore.getState();
    void s.init().then(() => {
      if (!current) return;
      const { activeId: open, conversations, select } = useChatStore.getState();
      if (held && conversations.some((x) => x.id === held)) {
        if (open !== held) void select(held);
      } else newChat();
      setReady(true);
    });
    return () => {
      current = false;
    };
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (ready) held = activeId;
  }, [ready, activeId]);

  const openFull = React.useCallback(() => go(conversationPath(useChatStore.getState().activeId)), [go]);

  // There is no room here for what stands beside a chat: the full one has it.
  const replyActions = useReplyActions(c, { openMade: openFull });
  const threadActions = React.useMemo<ThreadActions>(
    () => ({
      say,
      fill,
      answerWith: setModel,
      openUrl: (url) => window.open(url, "_blank", "noopener,noreferrer"),
      openFile: openFull,
    }),
    [say, fill, setModel, openFull],
  );

  return (
    <aside
      aria-label="Ask Atlas"
      // Beside the page only where that leaves the page a full width of its own. Else it lies over its right side.
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-border bg-background motion-safe:animate-in motion-safe:slide-in-from-right-4 motion-safe:duration-200 md:w-[24rem] md:border-l max-[1699px]:md:shadow-float min-[1700px]:static min-[1700px]:z-auto min-[1700px]:shrink-0"
    >
      <div className="flex h-12 shrink-0 items-center gap-0.5 pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{(!empty && chat?.title) || "Ask Atlas"}</h2>
        {!empty && (
          <>
            <IconButton label="Start over" onClick={newChat}>
              <SquarePen />
            </IconButton>
            <IconButton label="Open as a full chat" onClick={openFull}>
              <Maximize2 />
            </IconButton>
          </>
        )}
        <IconButton label="Close" keys="Ctrl+J" onClick={close}>
          <X />
        </IconButton>
      </div>
      <ThreadActionsProvider value={threadActions}>
        <ReplyActionsProvider value={replyActions}>
          <div className="min-h-0 flex-1">
            {ready && (
              <Thread
                turns={empty ? null : <ChatThread runKey={c.runKey} around={c.around} />}
                resetKey={activeId ?? "new"}
                running={c.streaming || !!c.around.checking}
                greeting={<p className="text-sm text-muted-foreground">Atlas can see this page. Mark a part of it to ask about just that.</p>}
                suggestions={
                  <div className="flex flex-wrap justify-center gap-2 px-1">
                    {ideasFor(pathname).map((i) => (
                      <Suggestion key={i} onClick={() => say(i)}>
                        {i}
                      </Suggestion>
                    ))}
                  </div>
                }
                onFiles={(dropped) => void c.addFiles(Array.from(dropped))}
                above={c.above}
                composer={<ChatComposer {...c.box} placeholder={empty ? "Ask about this page" : c.box.placeholder} slim onNewProject={openFull} onVoice={() => setVoice(true)} />}
              />
            )}
          </div>
        </ReplyActionsProvider>
      </ThreadActionsProvider>
      {voice && <VoiceMode open onClose={() => setVoice(false)} runTurn={runner} near={lastAsked()} />}
    </aside>
  );
}
