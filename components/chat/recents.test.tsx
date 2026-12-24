import { act, fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ask, useAsksStore } from "@/lib/chat/session/asks";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import type { Conversation } from "@/lib/chat/types";
import { useChatStore } from "@/lib/store/chat-store";
import { ChatRecents } from "./recents";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/news", useRouter: () => ({ push, prefetch: vi.fn() }) }));

const chat = (id: string, title: string, over: Partial<Conversation> = {}): Conversation => ({ id, title, createdAt: Date.now(), updatedAt: Date.now(), ...over });

beforeEach(() => {
  // Any two pages of Atlas share a document then, and a chat opens without loading a new one.
  vi.stubGlobal("crossOriginIsolated", true);
  push.mockClear();
  useAsksStore.setState({ waiting: {} });
  useChatRunStore.setState({ running: {}, side: {} });
  useChatStore.setState({
    conversations: [chat("a", "Garden plans"), chat("b", "Trip to Lisbon"), chat("t", "Not saved", { temporary: true })],
    activeId: null,
    hydrated: true,
    init: async () => {},
  });
});

describe("the chats in the menu", () => {
  it("has the saved ones, and opens one from any page", () => {
    render(<ChatRecents />);
    expect(screen.queryByText("Not saved")).toBeNull();
    fireEvent.click(screen.getByText("Trip to Lisbon"));
    expect(push).toHaveBeenCalledWith("/chat/b");
  });

  it("does not say there are none before it knows", () => {
    useChatStore.setState({ hydrated: false, conversations: [] });
    render(<ChatRecents />);
    expect(screen.queryByText(/will be listed here/)).toBeNull();
    act(() => useChatStore.setState({ hydrated: true }));
    expect(screen.getByText(/will be listed here/)).toBeTruthy();
  });

  it("marks a chat that waits for an answer", () => {
    void ask("b", { kind: "question", question: "Which week?" });
    render(<ChatRecents />);
    expect(screen.getByText("Waiting for you")).toBeTruthy();
  });
});
