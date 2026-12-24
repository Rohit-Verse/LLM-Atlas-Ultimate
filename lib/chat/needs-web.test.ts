import { describe, expect, it } from "vitest";
import { needsWeb } from "./needs-web";

describe("needsWeb", () => {
  it.each(["What is new in AI today?", "latest Next.js release", "Look it up please", "Summarise https://example.com/a", "Who won the 2026 final?"])(
    "looks things up for %s",
    (t) => expect(needsWeb(t)).toBe(true),
  );
  it.each(["Explain how OAuth PKCE works", "Write a haiku about rain", "Fix this function", "What is 17% of 340?"])("leaves %s to the model", (t) =>
    expect(needsWeb(t)).toBe(false),
  );
});
