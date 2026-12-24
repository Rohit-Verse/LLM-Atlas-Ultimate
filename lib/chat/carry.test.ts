import { expect, it } from "vitest";
import { textFile } from "./carry";

it("makes a file of a page's text, with a name a disk accepts", () => {
  const f = textFile('Which is best: "A" or B?', "# Hello");
  expect(f).toMatchObject({ name: "Which is best A or B.md", kind: "text", text: "# Hello", size: 7 });
  expect(f.more).toBeUndefined();
});

it("says what it leaves out of a long one", () => {
  const f = textFile("", "x".repeat(25_000));
  expect(f.name).toBe("Notes.md");
  expect(f.text).toHaveLength(24_000);
  expect(f.more).toBe("1,000 more characters");
});
