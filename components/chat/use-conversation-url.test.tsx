import { waitFor } from "@testing-library/react";
import { render } from "@/components/test-render";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/lib/chat/types";
import { useChatStore } from "@/lib/store/chat-store";
import { useConversationUrl } from "./use-conversation-url";

vi.mock("next/navigation", () => ({ usePathname: () => "/chat/a" }));

function Page() {
  useConversationUrl(() => {});
  return null;
}

describe("the title of the window", () => {
  afterEach(() => useChatStore.setState({ conversations: [], activeId: null }));

  it("stays the name of the chat, however late the route writes its own, and leaves the next page's alone", async () => {
    useChatStore.setState({ activeId: "a", conversations: [{ id: "a", title: "Garden plans", messages: [] } as unknown as Conversation] });
    render(<Page />);
    expect(document.title).toBe("Garden plans · LLM Atlas");
    await new Promise((r) => setTimeout(r, 150));
    document.title = "Chat · LLM Atlas";
    await waitFor(() => expect(document.title).toBe("Garden plans · LLM Atlas"));
    document.title = "Models · LLM Atlas";
    await new Promise((r) => setTimeout(r, 20));
    expect(document.title).toBe("Models · LLM Atlas");
  });
});
