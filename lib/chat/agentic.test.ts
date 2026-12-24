import { describe, it, expect } from "vitest";
import type { ChatMessage } from "./types";
import {
  askedFor,
  aboutModels,
  BUILD_THRESHOLD,
  detectBuildIntent,
  isBuild,
  leavesOpen,
  takesSteps,
  wantsLook,
  wantsPython,
  WEIGHTS,
  type BuildSignal,
} from "./agentic";

const verdict = (text: string, extra = {}) => detectBuildIntent({ text, ...extra }).verdict;

describe("takesSteps", () => {
  it.each([
    "Build a complete booking system",
    "Build an app with accounts, a calendar, reminders and an export",
    "Make a site with several pages",
    "1. a login page\n2. a dashboard\n3. settings",
  ])("for %j", (t) => expect(takesSteps(t)).toBe(true));
  it.each(["Build a tip calculator", "Look up what is new about Kimi, then build me a one-page summary card of it", "Make a landing page with a menu and a sign-up form"])("not for %j", (t) => expect(takesSteps(t)).toBe(false));
});

describe("leavesOpen", () => {
  it.each(["Build me an app", "make a website please", "Can you create a nice game for me?", "I want you to build something"])("sees that %j does not say what about", (t) => expect(leavesOpen(t)).toBe(true));
  it.each(["Build a tip calculator", "Make a landing page for a coffee shop", "Build a snake game", "Create an app for tracking expenses", "Make the header blue", "Erstelle eine Seite über Kaffee"])("sees that %j does", (t) => expect(leavesOpen(t)).toBe(false));
});

describe("wantsLook", () => {
  it.each(["The Clear button does nothing, fix it", "it doesn't work", "Nothing happens when I press Add", "Test it on a phone", "check that every link goes somewhere", "There is an error in the console"])("for %j", (t) => expect(wantsLook(t)).toBe(true));
  it.each(["Make the header blue", "Add a section about opening hours", "Use a larger font", "Translate it to German"])("not for %j", (t) => expect(wantsLook(t)).toBe(false));
});

describe("wantsPython", () => {
  it.each([
    "Make an Excel file with my budget",
    "Turn this into a PDF",
    "Analyse the data and plot it",
    "Write a Python script that parses these logs",
    "Calculate the monthly payments and put them in a table",
    "Design a spreadsheet that tracks invoices",
  ])("for %j", (t) => expect(wantsPython(t)).toBe(true));
  it.each(["Build a tip calculator", "Make a landing page for a coffee shop", "Build a computer shop page", "Build a flight simulator in the browser", "Make the header blue"])("not for %j", (t) => expect(wantsPython(t)).toBe(false));
  it("when there is a file only it can read or make", () => {
    expect(wantsPython("Make the header bold", ["budget.xlsx"])).toBe(true);
    expect(wantsPython("Make the header bold", ["index.html", "styles.css"])).toBe(false);
  });
});

describe("detectBuildIntent — builds", () => {
  it("recognises an instruction to produce something", () => {
    const builds = [
      "Build me a single-page expense tracker with a chart",
      "Create a landing page for a coffee subscription, then write the README",
      "Write a Python script that parses these logs and outputs a CSV summary",
      "Make a React dashboard showing revenue by month",
      "Implement a CLI tool that renames files by EXIF date",
      "Generate a full slide deck on our Q3 results",
      "Scaffold a Next.js app with Tailwind and a working contact form",
      "Port this jQuery widget to a React component",
      "Build a snake game I can play in the browser",
      "Put together a production-ready pricing page from scratch",
      "Design a spreadsheet that tracks freelance invoices end to end",
      "Refactor this into multiple files and add a test suite",
    ];
    for (const t of builds) expect(verdict(t), t).toBe("build");
  });

  it("counts a numbered or bulleted list as multi-step", () => {
    expect(
      verdict("Write a report:\n1. summarise the data\n2. chart it\n3. add a conclusion"),
    ).toBe("build");
  });
});

describe("detectBuildIntent — not builds", () => {
  it("leaves ordinary questions and short asks alone", () => {
    const chats = [
      "What is the difference between a mutex and a semaphore?",
      "Why does my React component re-render on every keystroke?",
      "Explain how OAuth PKCE works",
      "Summarise this article",
      "Compare Postgres and SQLite for a small app",
      "Translate this paragraph into Spanish",
      "thanks!",
      "who wrote Dune",
      "Is Rust worth learning in 2026?",
      "How do I center a div",
      "Tell me about the Model Context Protocol",
      "when did the Apollo program end",
    ];
    for (const t of chats) expect(verdict(t), t).toBe("chat");
  });

  // A build verb in a question about building is still a question.
  it("does not fire on a question that merely mentions building", () => {
    expect(verdict("How would you build a rate limiter?")).toBe("chat");
    expect(verdict("What is the best way to create a design system?")).toBe("chat");
  });

  // ...unless it also asks for the thing. "Explain X, then write it" is a build.
  it("still fires when a question is followed by a real instruction", () => {
    expect(
      verdict("What would a good README for a CLI tool look like? Write one for this repo."),
    ).toBe("build");
  });
});

/**
 * The rule that fixes the most common real failure.
 *
 * Build mode used to apply to turn one and silently drop on turn two, because
 * "now make the header blue" scores nothing on any lexical signal. Users describe
 * this as Atlas forgetting what it was doing.
 */
describe("an existing build keeps the conversation in build mode", () => {
  it("clears the threshold on its own", () => {
    expect(WEIGHTS.hasBuild).toBeGreaterThanOrEqual(BUILD_THRESHOLD);
  });

  it("keeps terse follow-ups in build mode", () => {
    for (const t of ["now make the header blue", "add a footer", "fix the spacing", "one more page"]) {
      expect(detectBuildIntent({ text: t, workspaceFileCount: 3 }).verdict, t).toBe("build");
      expect(detectBuildIntent({ text: t }).verdict, t).toBe("chat");
    }
  });

  // A genuine question in a build conversation is still a question: the -0.4
  // penalty has to be able to pull it back under the line.
  it("does not drag a plain question into build mode", () => {
    expect(
      detectBuildIntent({ text: "what does useMemo do?", workspaceFileCount: 3 }).verdict,
    ).toBe("chat");
  });
});

describe("attachments", () => {
  it("treats attached data as an instruction to do something with it", () => {
    expect(
      detectBuildIntent({
        text: "summarise this by month",
        attachments: [{ kind: "csv", name: "sales.csv" }],
      }).score,
    ).toBeGreaterThan(detectBuildIntent({ text: "summarise this by month" }).score);
  });

  it("does not treat an image or a PDF as a build signal", () => {
    expect(
      detectBuildIntent({
        text: "what is in this?",
        attachments: [{ kind: "image", name: "a.png" }],
      }).verdict,
    ).toBe("chat");
  });
});

describe("reasons", () => {
  it("names the rules that fired, so the UI can explain itself", () => {
    const s = detectBuildIntent({ text: "Build a dashboard in React, end to end" });
    expect(s.reasons).toContain("build instruction");
    expect(s.reasons).toContain("deliverable noun");
    expect(s.reasons).toContain("names a technology or file");
  });

  it("handles empty input without crashing", () => {
    expect(detectBuildIntent({ text: "" }).verdict).toBe("chat");
    expect(detectBuildIntent({ text: "   " }).reasons).toBeInstanceOf(Array);
  });
});

describe("isBuild", () => {
  const build: BuildSignal = { score: 1, reasons: [], verdict: "build" };
  const chat: BuildSignal = { score: 0, reasons: [], verdict: "chat" };

  it("knows whether it has to do with models", () => {
    for (const t of ["Build a page about the best open models", "a summary card of Kimi K3.2 Flash", "Compare LLMs", "what does Claude cost?"]) expect(aboutModels(t), t).toBe(true);
    for (const t of ["Build a landing page for a coffee shop", "Make it blue", "a snake game", "Explain how rain forms"]) expect(aboutModels(t), t).toBe(false);
    expect(aboutModels("Make a page of it", "Which open model is best?")).toBe(true);
  });


  it("does what the person set, and goes by the message when it is left to Atlas", () => {
    expect([isBuild("off", build), isBuild("always", chat)]).toEqual([false, true]);
    expect([isBuild("auto", build), isBuild("auto", chat)]).toEqual([true, false]);
  });
});

describe("askedFor", () => {
  const SITE = "Build a website for a bike repair shop with three pages";
  const thread = (...said: (string | Partial<ChatMessage>)[]) =>
    said.map((s, i) => ({ id: `m${i}`, role: i % 2 ? "assistant" : "user", content: "", createdAt: i, ...(typeof s === "string" ? { content: s } : s) }) as ChatMessage);
  const stopped = { stopReason: "person" };

  it.each([
    ["after Stop, a wish is still about what was stopped", thread(SITE, stopped, "Use blue instead"), `${SITE}\n\nUse blue instead`],
    ["through several that were stopped", thread(SITE, stopped, "Add our opening hours", stopped, "Continue with the plan."), `${SITE}\n\nAdd our opening hours\n\nContinue with the plan.`],
    ["what was asked back belongs to the request", thread(SITE, "Happy to! Which colours do you like?", "Green and white"), `${SITE}\n\nGreen and white`],
    ["so does a yes to what was proposed", thread(SITE, "I would make three pages, with one style for all.", "Yes, go ahead"), `${SITE}\n\nYes, go ahead`],
    ["and another try after nothing came back", thread(SITE, { error: true, content: "Nobody is answering." }, "try again"), `${SITE}\n\ntry again`],
  ])("%s", (_, path, all) => {
    expect(askedFor(path)).toBe(all);
    expect(detectBuildIntent({ text: all }).verdict).toBe("build");
  });

  it.each([
    ["a question", thread(SITE, stopped, "What would it cost to host?")],
    ["thanks", thread(SITE, "Here it is. Do you like it?", "Thanks, that is great")],
    ["another subject", thread(SITE, "Here is your site.", "A limerick about tea")],
    ["another wish after an error", thread(SITE, { error: true, content: "Nobody is answering." }, "A limerick about tea")],
    ["the first message", thread("Use blue")],
  ])("%s stands alone", (_, path) => {
    expect(askedFor(path)).toBe(path.at(-1)!.content);
  });
});
