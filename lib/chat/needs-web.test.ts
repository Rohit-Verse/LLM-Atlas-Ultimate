import { describe, expect, it } from "vitest";
import { needsWeb, restsOnFacts } from "./needs-web";

describe("needsWeb", () => {
  it.each(["What is new in AI today?", "latest Next.js release", "Look it up please", "Summarise https://example.com/a", "Who won the 2026 final?"])(
    "looks things up for %s",
    (t) => expect(needsWeb(t)).toBe(true),
  );
  it.each(["Explain how OAuth PKCE works", "Write a haiku about rain", "Fix this function", "What is 17% of 340?"])("leaves %s to the model", (t) =>
    expect(needsWeb(t)).toBe(false),
  );
});

describe("restsOnFacts", () => {
  it.each([
    "Build a page about volcanoes",
    "Make a one-page site explaining photosynthesis",
    "Create a timeline of the Roman empire as a web page",
    "Build a quiz on the planets",
    "Make slides comparing solar and wind power",
    "Write a report about the car market",
    "Build a landing page for our bakery with the latest bread prices",
    "Turn https://example.com into a card",
    "Make a page with the latest AI model prices",
    "Build a dashboard of the current exchange rates",
  ])("%s", (t) => expect(restsOnFacts(t)).toBe(true));

  it.each([
    "Build me a small unit converter as a web page: length, weight and temperature.",
    "Build a landing page for a small bakery.",
    "Make a web page with a number and a button called Count that adds 1 to it.",
    "Create a todo app with drag and drop",
    "Build a page about me",
    "Make the header blue and put the button on the right",
    "Write a memory game",
    "Make the page work on mobile",
    "Build me a small habit tracker: add habits, tick off days of this week, show the streak.",
    "Make a to-do list where I can see what is due today and tomorrow",
    "Build a clock that shows the current time, newest alarm first",
    "Make a weather card with made-up numbers",
  ])("nothing to look up for: %s", (t) => expect(restsOnFacts(t)).toBe(false));
});
