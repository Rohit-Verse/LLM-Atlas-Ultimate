import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown, StreamingMarkdown } from "./markdown";

const html = (el: React.ReactElement) => render(el).container.innerHTML;

describe("line breaks", () => {
  const NAMES = "Yangtze\nGanges\nMekong";

  it("are kept in an answer, while it is written and after", () => {
    expect(html(<Markdown>{NAMES}</Markdown>)).toContain("Yangtze<br>\nGanges<br>\nMekong");
    expect(html(<StreamingMarkdown>{NAMES}</StreamingMarkdown>)).toContain("Yangtze<br>\nGanges<br>\nMekong");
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
