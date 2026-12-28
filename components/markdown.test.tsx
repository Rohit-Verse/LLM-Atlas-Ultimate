import { render, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

const html = (el: React.ReactElement) => render(el).container.innerHTML;

describe("line breaks", () => {
  const NAMES = "Yangtze\nGanges\nMekong";

  it("are kept in an answer, while it is written and after", () => {
    expect(html(<Markdown>{NAMES}</Markdown>)).toContain("Yangtze<br>\nGanges<br>\nMekong");
    expect(html(<Markdown streaming>{NAMES}</Markdown>)).toContain("Yangtze<br>\nGanges<br>\nMekong");
    expect(html(<Markdown>{"- **one**\n  two\n- three"}</Markdown>)).toContain("<strong>one</strong><br>\ntwo");
  });

  it("are a space in a document, as everywhere Markdown is read", () => {
    expect(html(<Markdown document>{NAMES}</Markdown>)).not.toContain("<br>");
  });

  it("change nothing about code, tables and paragraphs", () => {
    const out = html(<Markdown>{"One\n\nTwo\n\n`a`\n\n```\nx\ny\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |"}</Markdown>);
    expect(out).not.toContain("<br>");
    expect(out).toContain("x\ny");
  });
});

describe("an answer drawn block by block", () => {
  const same = (s: string) => s.replace(/>\s+</g, "><");
  /** In one piece: a definition nobody uses keeps it from being split. */
  const whole = (text: string) => same(renderToStaticMarkup(<Markdown>{`${text}\n\n[unused]: https://example.com`}</Markdown>));

  it.each([
    ["headings, text and rules", "# A\n\nOne **two**\nthree\n\n---\n\n## B\n\n\n\nFour `five`"],
    ["lists over blank lines", "Steps:\n\n1. One\n\n2. Two\n\n   more\n\n   ```js\n   a\n\n   b\n   ```\n\n3. Three\n\nDone\n\n- a\n- b\n\nEnd"],
    ["tasks, tables and quotes", "- [x] a\n- [ ] b\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n> one\n\n> two\n\nText ~~gone~~ https://example.com"],
    ["code of every kind", "````md\n```\nx\n```\n\ny\n````\n\n~~~\na\n\nb\n~~~\n\n    four\n\n    more\n\nend"],
    ["sums and prices", "It costs $5, not $6.\n\n$$\na = b\n\nc\n$$\n\n$$x$$\n\nend"],
    ["a list after its text", "Text\n- a\n- b\n\nText\n\n* c\n\n+ d"],
  ])("is the same as in one piece: %s", (_, text) => {
    expect(same(renderToStaticMarkup(<Markdown>{text}</Markdown>))).toBe(whole(text));
  });

  it("stays in one piece where one part explains another", () => {
    expect(html(<Markdown>{"See [it][1].\n\n[1]: https://example.com"}</Markdown>)).toContain('href="https://example.com"');
    expect(html(<Markdown>{"Said[^1].\n\n[^1]: Who said it."}</Markdown>)).toContain("Who said it.");
  });

  it("gives code its colours once it is done, also the first time", async () => {
    const code = "Look:\n\n```js\nconst a = 1;\n```";
    const { container, rerender } = render(<Markdown streaming>{code}</Markdown>);
    const first = container.querySelector("p");
    expect(container.querySelector(".hljs-keyword")).toBeNull();
    rerender(<Markdown>{code}</Markdown>);
    await waitFor(() => expect(container.querySelector(".hljs-keyword")).not.toBeNull());
    expect(container.querySelector("p")).toBe(first);
  });
});
