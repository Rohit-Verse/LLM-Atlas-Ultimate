import { describe, expect, it } from "vitest";
import { buildSystemPrompt as codePrompt } from "@/lib/code/engine/context";
import { buildSystemPrompt as chatPrompt } from "@/lib/store/settings-store";
import { todayLine } from "./today";

describe("todayLine", () => {
  it("names the day in full, so that no two readings are possible", () => {
    expect(todayLine(new Date(2026, 11, 24))).toBe("Today is Thursday, 24 December 2026.");
  });

  it("goes with a warning not to make up what only the person knows", () => {
    expect(chatPrompt({ style: "normal", buildMode: true } as unknown as Parameters<typeof chatPrompt>[0])).toContain("[your IBAN]");
    expect(chatPrompt({ style: "normal" } as unknown as Parameters<typeof chatPrompt>[0])).not.toContain("[your IBAN]");
  });

  it("is said in Chat and in Code", () => {
    expect(chatPrompt({ style: "normal" } as unknown as Parameters<typeof chatPrompt>[0])).toContain(todayLine());
    expect(codePrompt({ projectName: "x", runtime: "memory", mode: "ask" } as unknown as Parameters<typeof codePrompt>[0])).toContain(todayLine());
  });
});
