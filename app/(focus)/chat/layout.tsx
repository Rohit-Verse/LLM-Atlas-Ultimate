import type { Metadata } from "next";
import { ChatClient } from "@/components/chat/chat-client";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Chat",
  description:
    "A premium conversational interface over any model, with artifacts, tools, and persistent memory.",
};

/**
 * Chat lives in the layout, not the page.
 *
 * `/chat` and `/chat/<id>` are two pages, and a page is remounted when its
 * route changes. Held here, the chat component survives moving between
 * conversations by URL, so a reply that is still streaming is not torn down by
 * a change of address. Both pages render nothing.
 * They go inside it, not beside it: see `Root`.
 */
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return (
    <Root>
      <ChatClient>{children}</ChatClient>
    </Root>
  );
}
