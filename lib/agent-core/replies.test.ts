import { describe, expect, it } from "vitest";
import { announcesAction, claimsChange, classifyReply } from "./replies";

describe("announcesAction", () => {
  it.each([
    "Let me read the file first.",
    "I'll now update the component to use the new hook.",
    "The bug is in `sum`. Now I'll fix it:",
    "Great, that works.\n\nNext, I will add the tests.",
    "I found the problem.\n\nNow updating the styles:",
    "Okay, I'm going to create the page.",
    "I need to check how the router is set up.",
    "Got it. I'll update the header.",
    "I'll use the fetch API for this.",
    "Sure, I'll keep the styles and change the title.",
  ])("sees a promise in %j", (s) => expect(announcesAction(s)).toBe(true));

  it.each([
    "I fixed the bug in `sum` and the tests pass.",
    "Done. Let me know if you want anything else.",
    "I'll start with the parser.\n\nThe parser is fixed and all 12 tests pass.",
    "Would you like me to add tests?",
    "I will need your API key before I can continue. Which one should I use?",
    "Here is the code:\n\n```js\nlet a = 1;\n```",
    "You can now run `npm run dev`.",
    "I'll be happy to help with anything else.",
    "Saved. I'll use metric units and keep answers short.",
    "I'll use metric units and keep my answers short.",
    "Understood. I'll use TypeScript.",
    "I'll write comments in German from now on.",
    "I'll keep that in mind.",
    "",
  ])("sees an answer in %j", (s) => expect(announcesAction(s)).toBe(false));
});

describe("classifyReply", () => {
  it("tells nothing, thinking only, a promise and an answer apart", () => {
    expect(classifyReply({ content: " ", reasoning: "" })).toBe("empty");
    expect(classifyReply({ content: "", reasoning: "hmm" })).toBe("reasoning_only");
    expect(classifyReply({ content: "Let me check the tests.", reasoning: "" })).toBe("announced");
    expect(classifyReply({ content: "It is 4.", reasoning: "" })).toBe("answer");
    expect(classifyReply({ content: "", reasoning: "", images: 1 })).toBe("answer");
  });
});

describe("claimsChange", () => {
  it("recognises a claim of work done", () => {
    expect(claimsChange("I've updated `app.ts` to handle nulls.")).toBe(true);
    expect(claimsChange("I created three files.")).toBe(true);
    expect(claimsChange("Successfully, we fixed the bug.")).toBe(true);
  });
  it("ignores explanations and honest denials", () => {
    expect(claimsChange("The function was created to parse dates.")).toBe(false);
    expect(claimsChange("I have fixed nothing: no changes were needed.")).toBe(false);
    expect(claimsChange("I did not change any files.")).toBe(false);
  });
});
