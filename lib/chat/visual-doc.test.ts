import { describe, expect, it } from "vitest";
import { readVisualMessage, VISUAL_CHANNEL, visualDoc, visualPage } from "./visual-doc";

const theme = { dark: true, text: "#eee", muted: "#999", line: "#333", surface: "#222", accent: "#D9752F", series: ["#1", "#2", "#3", "#4"] };

describe("the page of a drawing", () => {
  it("puts the rules before the model's code, and allows no network", () => {
    const doc = visualDoc("<p>Hello</p><script>go()</script>", "https://atlas.test", theme);
    expect(doc.indexOf("Content-Security-Policy")).toBeGreaterThan(0);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("go()"));
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("--chart-4:#4");
    expect(doc).toContain("color-scheme:dark");
  });

  it("does the same for a whole page", () => {
    const doc = visualDoc("<!doctype html><html><head><title>x</title></head><body><script>go()</script></body></html>", "https://atlas.test", theme);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<title>"));
  });
});

describe("what a drawing may say", () => {
  const say = (m: object) => readVisualMessage({ channel: VISUAL_CHANNEL, ...m });
  it("is how tall it is, within reason", () => {
    expect(say({ height: 320 })).toEqual({ height: 320 });
    expect(say({ height: 99_999 })).toEqual({ height: 900 });
    expect(say({ height: Number.NaN })).toBeNull();
    // It has not been laid out yet.
    expect(say({ height: 0 })).toBeNull();
  });
  it("is a question, cut to a length a question has", () => {
    expect(say({ ask: "  What if it rains?  " })).toEqual({ ask: "What if it rains?" });
    expect((say({ ask: "x".repeat(5_000) }) as { ask: string }).ask).toHaveLength(600);
    expect(say({ ask: "   " })).toBeNull();
  });
  it("is nothing else", () => {
    for (const m of [null, 1, "height", {}, { height: 10 }, { channel: "other", height: 10 }]) expect(readVisualMessage(m)).toBeNull();
    expect(say({ run: "alert(1)" })).toBeNull();
  });
});

describe("a drawing kept as a page", () => {
  it("stands on its own, light and dark", () => {
    const page = visualPage("<p>Hello</p>", "Rates & <costs>");
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).toContain("<title>Rates &amp; &lt;costs></title>");
    expect(page).toContain("prefers-color-scheme:dark");
    expect(page).toContain("<p>Hello</p>");
  });

  it("does not break on a button that asked something", () => {
    expect(visualPage("<button onclick=\"atlas.ask('why?')\">Why</button>", "x")).toContain("window.atlas = { ask() {} }");
  });

  it("takes the parts out of a whole document", () => {
    const page = visualPage("<html><head><style>p{color:red}</style></head><body><p>In</p></body></html>", "x");
    expect(page.match(/<body>/g)).toHaveLength(1);
    expect(page).toContain("p{color:red}");
    expect(page).toContain("<p>In</p>");
  });
});
