"use client";

/**
 * Ask Atlas: a conversation beside any page, and voice from anywhere.
 *
 * This is on every page, so it is only the keys and two switches. The
 * conversation itself is loaded when it is opened for the first time.
 */

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { usePanels } from "@/lib/store/panels-store";
import { useVoiceStore } from "@/lib/store/voice-store";

const AskPanel = dynamic(() => import("@/components/ask/ask-panel").then((m) => m.AskPanel), { ssr: false });
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), { ssr: false });
const VoiceWakeListener = dynamic(() => import("@/components/voice/voice-wake").then((m) => m.VoiceWakeListener), { ssr: false });

/** Where one is talking to Atlas already. */
const CONVERSATION = /^\/(chat|code)(\/|$)/;
const CHAT = /^\/chat(\/|$)/;

export function AskMount() {
  const pathname = usePathname();
  const asked = usePanels((s) => s.ask);
  const voice = usePanels((s) => s.voice);
  const setVoice = usePanels((s) => s.setVoice);
  const wake = useVoiceStore((s) => s.wakeWord);
  const beside = asked && !CONVERSATION.test(pathname);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j") return;
      e.preventDefault();
      if (CONVERSATION.test(window.location.pathname)) return void toast("You are already talking to Atlas here");
      const s = usePanels.getState();
      s.setAsk(!s.ask);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      {beside && <AskPanel />}
      {/* Where a chat is on screen, what is said becomes part of it: that chat shows this itself. */}
      {voice && !beside && !CHAT.test(pathname) && <VoiceMode open onClose={() => setVoice(false)} />}
      {/* Never two that listen at once. */}
      {wake && <VoiceWakeListener armed={!voice} onWake={() => setVoice(true)} />}
    </>
  );
}
