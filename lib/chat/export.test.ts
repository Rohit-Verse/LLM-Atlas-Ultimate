import { describe, expect, it } from "vitest";
import { toHtml, toMarkdown } from "./export";
import type { ChatMessage, Conversation } from "./types";

const conv = { id: "c", title: "Rates <and> fees", createdAt: 0, updatedAt: 0 } as Conversation;
const msg = (m: Partial<ChatMessage>) => ({ id: "x", createdAt: 0, content: "", ...m }) as ChatMessage;

describe("toMarkdown", () => {
  it("is what was asked and answered, under the names people know", () => {
    const md = toMarkdown(conv, [msg({ role: "user", content: "Hi" }), msg({ role: "assistant", content: "Hello.", model: "m1", reasoning: "They greet me." })], (id) => (id === "m1" ? "Model One" : "?"));
    expect(md).toMatch(/^# Rates <and> fees\n\n_Exported from LLM Atlas, .+_\n\n## You\n\nHi\n\n## Model One\n\nHello\.\n$/);
  });
});

describe("toHtml", () => {
  const render = (md: string) => `<p>${md}</p>`;

  it("is one standalone document with the title escaped", () => {
    const html = toHtml(conv, [msg({ role: "user", content: "hi" })], render);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Rates &lt;and&gt; fees</title>");
    expect(html).toContain("<style>");
    expect(html).not.toMatch(/<link|<script/);
  });

  it("escapes what the user wrote, and renders the reply through the renderer", () => {
    const html = toHtml(
      conv,
      [msg({ role: "user", content: "<b>x</b>\nline" }), msg({ role: "assistant", content: "**y**", model: "m1" })],
      render,
      (id) => (id === "m1" ? "Model One" : "?"),
    );
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;<br>line");
    expect(html).toContain("<p>**y**</p>");
    expect(html).toContain(">Model One<");
  });

  it("links only http sources and embeds generated images", () => {
    const html = toHtml(
      conv,
      [
        msg({
          role: "assistant",
          content: "a",
          sources: [
            { title: "Good", url: "https://e.com", snippet: "" },
            { title: "Bad", url: "javascript:alert(1)", snippet: "" },
          ],
          attachments: [
            { id: "i", name: "plot.png", kind: "image", mime: "image/png", size: 1, dataUrl: "data:image/png;base64,AAA" },
          ],
        }),
      ],
      render,
    );
    expect(html).toContain('<a href="https://e.com"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain('<img src="data:image/png;base64,AAA"');
  });
});
