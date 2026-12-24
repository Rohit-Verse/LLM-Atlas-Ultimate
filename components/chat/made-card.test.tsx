import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@/components/test-render";
import type { ChatMessage } from "@/lib/chat/types";
import type { FileVersion, MadeFile } from "./hooks/use-chat-files";
import { MadeCard, MadeFilesProvider } from "./made-card";

const reply = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: "r1", role: "assistant", content: "", createdAt: 0, ...over });
const version = (number: number, messageId?: string, title = "Tip calculator"): FileVersion => ({ type: "html", lang: "html", code: `v${number}`, title, path: "index.html", number, messageId });
const page = (...versions: FileVersion[]): MadeFile => ({ path: "index.html", id: "a", versions });

function card(files: MadeFile[], paths: string[], message = reply(), live = false) {
  const onOpen = vi.fn();
  render(
    <MadeFilesProvider value={files}>
      <MadeCard message={message} paths={paths} live={live} onOpen={onOpen} />
    </MadeFilesProvider>,
  );
  return { text: screen.getByRole("button").textContent, onOpen };
}

describe("the card for what a reply made", () => {
  it("names the page, and opens it", () => {
    const { text, onOpen } = card([page(version(1, "r1"))], ["styles.css", "index.html"]);
    expect(text).toContain("Tip calculator");
    expect(text).toContain("Web page, and 1 more file");
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("index.html");
  });

  it("says which version this reply left, and not the newest there is", () => {
    const { text } = card([page(version(1, "r0"), version(2, "r1"), version(3, undefined), version(4, "r2"))], ["index.html"]);
    // The third was mended by itself right after this reply, so it belongs to it.
    expect(text).toContain("version 3");
  });

  it("has the page's name while a tool is still changing it", () => {
    const { text } = card([page(version(1, "r0"), { ...version(2), number: undefined })], ["index.html"], reply(), true);
    expect(text).toContain("Tip calculator");
    expect(text).not.toContain("index.html");
  });

  it("counts lines while the page is written into the reply", () => {
    const { text } = card([], ["index.html"], reply({ content: '```html path="index.html"\n<title>Tips</title>\n<p>1</p>\n<p>2' }), true);
    expect(text).toContain("Tips");
    expect(text).toContain("Writing, 3 lines");
  });

  it("says which of several files is being written", () => {
    const { text } = card([page(version(1, "r1"))], ["index.html", "styles.css"], reply({ content: '```html path="index.html"\n<p>1</p>\n```\n\n```css path="styles.css"\nbody {\n  color: red' }), true);
    expect(text).toContain("Tip calculator");
    expect(text).toContain("Writing styles.css, 2 lines");
  });

  it("says how many errors are left", () => {
    expect(card([page(version(1, "r1"))], ["index.html"], reply({ artifactErrors: ["x is not defined"] })).text).toContain("1 error");
  });

  it("calls rows and columns a table", () => {
    const { text, onOpen } = card([], ["growth.csv"]);
    expect(text).toContain("growth.csv");
    expect(text).toContain("Table");
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("growth.csv");
  });

  it("goes by the file's name when it calls itself nothing", () => {
    expect(card([page(version(1, "r1", "index.html"))], ["index.html"]).text).toMatch(/^index\.html/);
  });
});
