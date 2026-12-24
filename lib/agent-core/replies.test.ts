import { describe, expect, it } from "vitest";
import { announcesAction, claimsChange, classifyReply, handsOver, saysDone, startsWriting } from "./replies";

describe("startsWriting", () => {
  it.each([
    "I found the official blog post. Here's a one-page summary card built as a standalone web page.",
    "Now I'll build the one-page summary card.",
    "I have everything I need from the official blog post. Building the page now.",
    "I have the details from Kimi's official blog. I'll put it together as one page.",
    "Now I'll write the complete card as a self-contained HTML file with a chart.",
  ])("hears it in %j", (text) => expect(startsWriting(text)).toBe(true));

  it.each([
    "",
    "I'll look up what is new and build a summary card for you.",
    "I'll build a comparison page of the five best models.",
    "Now I'll build the page. First, let me check the prices.",
    "I have all the scores. Now let me get the prices.",
    "Now I'll make a checklist.",
    "Here's what I found so far.",
  ])("and not in %j", (text) => expect(startsWriting(text)).toBe(false));

  it("knows when a thing is handed over", () => {
    expect(handsOver("Below is the full report.")).toBe(true);
    expect(handsOver("Here is how the page works.")).toBe(false);
  });
});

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

describe("saysDone", () => {
  it("hears that the work is over", () => {
    for (const said of [
      "```js path=\"script.js\"\n// next step: remaining files\n```\n\nAll five files are complete: `style.css`, `index.html` and `script.js`.",
      "The page is ready. Open index.html to see it.",
      "I've built the calculator and tried three bills.",
      "Your site is now complete.",
      "Everything is in place.",
      "Both pages are done.",
    ]) {
      expect(saysDone(said), said).toBe(true);
    }
  });

  it("does not when something is left, or nothing is said about it", () => {
    for (const said of [
      "The home page is ready. The menu page is still to do.",
      "I've written the styles. Next up is the contact page.",
      "I've created two of the files; the remaining files follow.",
      "Which colours should the page have?",
      "The page loads the list first and shows it.",
      "```html path=\"index.html\"\n<p>All pages are done</p>\n```",
    ]) {
      expect(saysDone(said), said).toBe(false);
    }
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
