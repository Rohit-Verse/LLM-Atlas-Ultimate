import { describe, expect, it } from "vitest";
import { decodeEntities, htmlTitle, htmlToMarkdown } from "./html-to-markdown";

describe("htmlToMarkdown", () => {
  it("keeps headings, paragraphs, emphasis and links", () => {
    const md = htmlToMarkdown(
      `<body><h1>Title</h1><p>Some <strong>bold</strong> and <em>soft</em> text with a <a href="/doc">link</a>.</p></body>`,
      "https://example.com/a/",
    );
    expect(md).toBe(
      "# Title\n\nSome **bold** and *soft* text with a [link](https://example.com/doc).",
    );
  });

  it("drops scripts, styles, navigation and forms", () => {
    const md = htmlToMarkdown(
      `<body><nav><a href="/">Home</a></nav><script>alert(1)</script><style>p{}</style><p>Kept</p><form><input></form><footer>©</footer></body>`,
    );
    expect(md).toBe("Kept");
  });

  it("prefers the main region when the page marks one", () => {
    const filler = "word ".repeat(60);
    const md = htmlToMarkdown(`<body><div>Chrome</div><main><p>${filler}</p></main></body>`);
    expect(md).not.toContain("Chrome");
    expect(md.startsWith("word")).toBe(true);
  });

  it("keeps code blocks verbatim and lists as bullets", () => {
    const md = htmlToMarkdown(
      `<ul><li>One</li><li>Two</li></ul><pre><code>if (a &lt; b) {\n  go();\n}</code></pre>`,
    );
    expect(md).toContain("- One\n- Two");
    expect(md).toContain("```\nif (a < b) {\n  go();\n}\n```");
  });

  it("turns tables into markdown tables", () => {
    const md = htmlToMarkdown(
      `<table><tr><th>Model</th><th>Price</th></tr><tr><td>A</td><td>$1</td></tr></table>`,
    );
    expect(md).toBe("| Model | Price |\n| --- | --- |\n| A | $1 |");
  });

  it("does not turn script links into links", () => {
    expect(htmlToMarkdown(`<p><a href="javascript:x()">Click</a></p>`)).toBe("Click");
  });
});

describe("helpers", () => {
  it("decodes named and numeric entities", () => {
    expect(decodeEntities("a &amp; b &#8212; &#x2019; &nbsp;")).toBe("a & b — ’  ");
  });
  it("reads the title", () => {
    expect(htmlTitle("<head><title> A &amp; B </title></head>")).toBe("A & B");
  });
});
