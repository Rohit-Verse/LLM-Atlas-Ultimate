import { act, fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ask, useAsksStore } from "@/lib/chat/session/asks";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import type { ChatMessage, Conversation } from "@/lib/chat/types";
import { useChatStore } from "@/lib/store/chat-store";
import { ChatNav } from "./nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/chat", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));

const chat = (id: string, title: string, over: Partial<Conversation> = {}): Conversation => ({ id, title, createdAt: Date.now(), updatedAt: Date.now(), ...over });
const said: Record<string, ChatMessage[]> = { a: [{ id: "m", role: "user", content: "How do I prune an olive tree in winter?", createdAt: 1 }] };

const show = () => {
  const on = { onNew: vi.fn(), onOpen: vi.fn(), onDialog: vi.fn() };
  render(<ChatNav {...on} />);
  return on;
};

beforeEach(() => {
  useAsksStore.setState({ waiting: {} });
  useChatRunStore.setState({ running: {} });
  useChatStore.setState({
    conversations: [chat("a", "Garden plans"), chat("b", "Trip to Lisbon"), chat("t", "Not saved", { temporary: true })],
    activeId: null,
    hydrated: true,
    loadMessages: async (id) => said[id] ?? [],
  });
});

describe("the list beside a chat", () => {
  it("has the saved chats, and opens one", () => {
    const on = show();
    expect(screen.queryByText("Not saved")).toBeNull();
    fireEvent.click(screen.getByText("Trip to Lisbon"));
    expect(on.onOpen).toHaveBeenCalledWith("b");
  });

  it("does not say there are none before it knows", () => {
    useChatStore.setState({ hydrated: false, conversations: [] });
    show();
    expect(screen.queryByText(/will be listed here/)).toBeNull();
    act(() => useChatStore.setState({ hydrated: true }));
    expect(screen.getByText(/will be listed here/)).toBeTruthy();
  });

  it("marks a chat that waits for an answer", () => {
    void ask("b", { kind: "question", question: "Which week?" });
    show();
    expect(screen.getByText("Waiting for you")).toBeTruthy();
  });

  it("finds what was said, not only the titles", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "olive" } });
    expect(await screen.findByText("olive")).toBeTruthy();
    expect(screen.getByText("Garden plans")).toBeTruthy();
    expect(screen.queryByText("Trip to Lisbon")).toBeNull();
  });
});
