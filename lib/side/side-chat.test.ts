import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";

const asked: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] }[] = [];
let answers: WireEvent[][] = [];
vi.mock("@/lib/sse-client", () => ({
  postSSE: async function* (_url: string, body: (typeof asked)[number]) {
    asked.push(structuredClone(body));
    yield* answers.shift() ?? [];
  },
}));
vi.mock("@/lib/hooks/use-route-env", () => ({ getRouteEnv: async () => null, routeEnvNow: () => null }));

import { askSide, forgetSide, sideOf, useSideStore, type SideWork } from "./side-chat";

const say = (t: string): WireEvent[] => [{ type: "delta", text: t }, { type: "done", finishReason: "stop" }];
const work = (over: Partial<SideWork> = {}): SideWork => ({ modelId: "m", headers: {}, about: () => "Person: Build a bakery page", tools: async () => ({ defs: [], run: vi.fn() }), ...over });
const turns = () => sideOf("chat:1")(useSideStore.getState());

describe("a side chat", () => {
  beforeEach(() => {
    asked.length = 0;
    forgetSide("chat:1");
  });

  it("knows the main conversation, and what was asked here before", async () => {
    answers = [say("Sourdough."), say("Two days.")];
    await askSide("chat:1", "What bread is it?", work());
    await askSide("chat:1", "How long does it take?", work());
    expect(turns().map((t) => [t.answer, t.state])).toEqual([["Sourdough.", "done"], ["Two days.", "done"]]);
    expect(String(asked[0].messages[0].content)).toContain("Person: Build a bakery page");
    expect(asked[1].messages.slice(1).map((m) => m.content)).toEqual(["What bread is it?", "Sourdough.", "How long does it take?"]);
  });

  it("says why when there is no answer, and does not keep it as one", async () => {
    answers = [[{ type: "error", message: "No key", code: "auth_required" }], say("Yes.")];
    await askSide("chat:1", "Is it?", work());
    expect(turns()[0].state).toBe("failed");
    await askSide("chat:1", "And now?", work());
    expect(asked.at(-1)!.messages.map((m) => m.role)).toEqual(["system", "user"]);
  });
});
