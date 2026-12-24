import { describe, it, expect } from "vitest";
import { recoveryNote, recoveryOutcome } from "./message-state";

describe("recoveryOutcome", () => {
  it("is a success when files parsed out of the answer", () => {
    expect(recoveryOutcome({ text: "…", files: 2 })).toBe("files");
  });

  it("is an answer, not a failure, when text arrived without files", () => {
    expect(recoveryOutcome({ text: "a long page of prose", files: 0 })).toBe("text-only");
  });

  it("is a failure only when nothing came back at all", () => {
    expect(recoveryOutcome({ text: "", files: 0 })).toBe("nothing");
    expect(recoveryOutcome({ text: "   \n ", files: 0 })).toBe("nothing");
  });

  it("says what happened, and that there is no file when there is none", () => {
    expect(recoveryNote("files")).toContain("without tools");
    expect(recoveryNote("text-only")).toContain("no file");
    expect(recoveryNote("nothing")).toBeNull();
  });
});
