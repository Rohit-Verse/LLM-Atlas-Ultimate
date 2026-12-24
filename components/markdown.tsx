"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { Check, Copy, Hash } from "lucide-react";
import { MarkdownTable } from "@/components/markdown-table";
import { MermaidBlock } from "@/components/mermaid";
import { remarkLineBreaks } from "@/lib/markdown/line-breaks";
import { useMarkdownPlugins } from "./markdown-plugins";
import { cn } from "@/lib/utils";
import { scanFences } from "@/lib/chat/artifact-extract";
import { parseChart } from "@/lib/chat/chart-spec";
import { splitMarkdownBlocks } from "@/lib/chat/markdown-blocks";
import { citationIndex, linkCitations } from "@/lib/chat/citation-links";
import type { WebSource } from "@/lib/chat/types";
import { CitationChip, CitationContext } from "./markdown-citations";
// No highlight.js stylesheet. `github-dark.css` used to be imported here and
// the `.hljs-*` rules in globals.css then had to out-specify it, which is why
// code blocks stayed dark on the light theme. The token rules stand alone now.

function extractText(node: React.ReactNode): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement(node))
    return extractText((node.props as any).children);
  return "";
}

const Drawing = ({ children }: { children: React.ReactNode }) => (
  <div role="status" className="not-prose my-3 grid h-40 animate-pulse place-items-center rounded-xl border border-border bg-surface-2/60 text-sm text-muted-foreground motion-reduce:animate-none">
    {children}
  </div>
);
// Fetched when an answer has one: charts bring a library with them.
const AnswerChart = dynamic(() => import("@/components/chat/blocks/chart"), { ssr: false, loading: () => <Drawing>Drawing a chart</Drawing> });
const AnswerVisual = dynamic(() => import("@/components/chat/blocks/visual"), { ssr: false, loading: () => <Drawing>Drawing</Drawing> });

/** Code longer than this folds, so one file is not three screens. */
const FOLD_LINES = 36;

/** A fenced block: a drawing when it is one, else code. */
function Fence({ children, open }: { children: React.ReactNode; /** Still being written. */ open: boolean }) {
  const codeEl = React.Children.toArray(children)[0] as React.ReactElement<{ className?: string; children?: React.ReactNode }> | undefined;
  const lang = /language-(\w+)/.exec(codeEl?.props.className ?? "")?.[1] ?? "text";
  const text = extractText(codeEl?.props.children);
  const chart = React.useMemo(() => (lang === "chart" && !open ? parseChart(text) : null), [lang, open, text]);

  if (lang === "mermaid") return <MermaidBlock code={text} />;
  if (lang === "chart") {
    if (open) return <Drawing>Drawing a chart</Drawing>;
    if (chart) return <div className="not-prose"><AnswerChart spec={chart} /></div>;
  }
  if (lang === "visual") return open ? <Drawing>Drawing</Drawing> : <AnswerVisual code={text} fallback={<CodeBlock>{children}</CodeBlock>} />;
  return <CodeBlock open={open}>{children}</CodeBlock>;
}

function CodeBlock({ children, open = false }: { children: React.ReactNode; open?: boolean }) {
  const codeEl = React.Children.toArray(children)[0] as
    React.ReactElement | undefined;
  const className: string = (codeEl?.props as any)?.className ?? "";
  const lang = /language-(\w+)/.exec(className)?.[1] ?? "text";
  const text = extractText((codeEl?.props as any)?.children);
  const [copied, setCopied] = React.useState(false);
  const [nums, setNums] = React.useState(false);
  const [all, setAll] = React.useState(false);

  const lineCount = text.replace(/\n$/, "").split("\n").length;
  // What is being written is watched as it comes, so it folds when it is done.
  const folded = !open && !all && lineCount > FOLD_LINES + 8;

  return (
    <div className="group relative my-4 overflow-hidden rounded-xl border border-border bg-code">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <span className="font-mono text-2xs text-muted-foreground">{lang}</span>
        <div className="flex items-center gap-3">
          {lineCount > 1 && (
            <button
              onClick={() => setNums((n) => !n)}
              title="Toggle line numbers"
              className={cn(
                "inline-flex items-center gap-1 text-2xs transition-colors hover:text-foreground",
                nums ? "text-action" : "text-muted-foreground",
              )}
            >
              <Hash className="size-3" /> Lines
            </button>
          )}
          <button
            onClick={() => {
              navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {copied ? (
              <>
                <Check className="size-3 text-success" /> Copied
              </>
            ) : (
              <>
                <Copy className="size-3" /> Copy
              </>
            )}
          </button>
        </div>
      </div>
      <div className={cn("flex overflow-x-auto", folded && "max-h-[30rem] overflow-y-hidden")}>
        {nums && lineCount > 1 && (
          <pre
            aria-hidden
            className="select-none border-r border-border/60 py-4 pl-4 pr-3 text-right text-sm leading-relaxed text-muted-foreground/50"
          >
            {Array.from({ length: lineCount }, (_, i) => i + 1).join("\n")}
          </pre>
        )}
        <pre className="min-w-0 flex-1 p-4 text-sm leading-relaxed">
          <code className={className}>{(codeEl?.props as any)?.children}</code>
        </pre>
      </div>
      {folded && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full border-t border-border py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          Show all {lineCount} lines
        </button>
      )}
    </div>
  );
}

/**
 * The typography every rendered document shares.
 *
 * `break-words` because `max-w-none` removes typography's own measure cap, so
 * nothing else stops a long unbroken token — a URL, a base64 blob, a minified
 * line — from widening the whole transcript.
 */
const PROSE = cn(
  "prose prose-sm max-w-none break-words dark:prose-invert",
  "prose-headings:font-semibold",
  "prose-p:text-foreground/90 prose-li:text-foreground/90",
  "prose-a:text-action prose-a:no-underline hover:prose-a:underline",
  "prose-strong:text-foreground prose-code:text-action",
  "prose-code:before:content-none prose-code:after:content-none",
  "prose-pre:bg-transparent prose-pre:p-0",
);

interface MarkdownProps {
  children: string;
  className?: string;
  /**
   * While true, skip syntax highlighting (the expensive step) so re-rendering
   * a rapidly-growing code block stays smooth. The block is highlighted once
   * streaming completes.
   */
  streaming?: boolean;
  /** A file and not something that was said: one line break is a space, as in every other reader of it. */
  document?: boolean;
  /**
   * Sources the text may cite as `[n]`. With them, each marker becomes a chip
   * that names its source on hover and opens it on click.
   */
  citations?: readonly WebSource[];
}

/** Rewrite `[n]` markers to `#cite-n` links when there is something to cite. */
function withCitations(text: string, citations?: readonly WebSource[]): string {
  return citations?.length ? linkCitations(text, citations.length) : text;
}

export const Markdown = React.memo(function Markdown({
  children,
  className,
  streaming = false,
  document = false,
  citations,
}: MarkdownProps) {
  const text = React.useMemo(() => withCitations(children, citations), [children, citations]);
  return (
    <CitationContext.Provider value={citations ?? null}>
      <div className={cn(PROSE, className)}>
        <MarkdownBody streaming={streaming} document={document}>
          {text}
        </MarkdownBody>
      </div>
    </CitationContext.Provider>
  );
});

/**
 * Markdown that is still arriving.
 *
 * Rendering the whole reply on every flush parses all of it every ~48 ms, so a
 * long answer got slower the longer it streamed. Split into blocks
 * (`splitMarkdownBlocks`), every finished block is memoised and only the tail
 * is parsed again. The blocks share one wrapper, so spacing between them is
 * the same as in a single document. Once the reply settles it is rendered by
 * `Markdown` as a whole, so the final output does not depend on the split.
 */
export const StreamingMarkdown = React.memo(function StreamingMarkdown({
  children,
  className,
  citations,
}: Omit<MarkdownProps, "streaming" | "document">) {
  const blocks = React.useMemo(
    () => splitMarkdownBlocks(withCitations(children, citations)),
    [children, citations],
  );
  return (
    <CitationContext.Provider value={citations ?? null}>
      <div className={cn(PROSE, className)}>
        {blocks.map((block, i) => (
          <MarkdownBody key={i} streaming>
            {block}
          </MarkdownBody>
        ))}
      </div>
    </CitationContext.Provider>
  );
});

/** `text` as a code block, however many back-ticks it has of its own. */
function inFence(text: string, lang: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${lang}\n${text.replace(/\n$/, "")}\n${fence}`;
}

const PLAIN_PRE = { pre: ({ children }: { children?: React.ReactNode }) => <pre className="min-w-0 flex-1 py-3 pr-4 font-mono">{children}</pre> };

/** A whole file as text: numbered, coloured, and with nothing around it. */
export const Source = React.memo(function Source({ text, lang, growing = false }: { text: string; lang: string; /** Still being written. */ growing?: boolean }) {
  const fenced = React.useMemo(() => inFence(text, lang), [text, lang]);
  const rehypePlugins = useMarkdownPlugins(fenced, growing);
  const lines = text.replace(/\n$/, "").split("\n").length;
  return (
    <div className="flex min-h-full w-max min-w-full bg-code text-xs leading-relaxed">
      <pre aria-hidden className="tnum sticky left-0 shrink-0 select-none bg-code py-3 pl-4 pr-3 text-right font-mono text-faint">
        {Array.from({ length: lines }, (_, i) => i + 1).join("\n")}
      </pre>
      <ReactMarkdown rehypePlugins={rehypePlugins} components={PLAIN_PRE}>
        {fenced}
      </ReactMarkdown>
    </div>
  );
});

/** The parse itself, with no wrapper, memoised on its text. */
const MarkdownBody = React.memo(function MarkdownBody({
  children,
  streaming,
  document = false,
}: {
  children: string;
  streaming: boolean;
  document?: boolean;
}) {
  // Chosen from the text, and fetched on demand — KaTeX and highlight.js are
  // ~580 KB between them and most documents need neither. See
  // `components/markdown-plugins.tsx`.
  const rehypePlugins = useMarkdownPlugins(children, streaming);
  // Only the last block of a text still arriving can be unfinished.
  const open = React.useMemo(() => streaming && scanFences(children).some((b) => !b.closed), [streaming, children]);

  return (
    <ReactMarkdown
      // `singleDollarTextMath: false` - remark-math's default treats a pair
      // of single `$` as inline math, which collides with the one thing
      // this whole product talks about constantly: prices. Found live, in
      // an answer quoting two catalog prices ("$0.16/M ... $0.35/M"): the
      // text between them was parsed as one LaTeX span and rendered as
      // squashed, italicised nonsense. `$$…$$` still works for real math;
      // a lone `$` now stays literal, which is what a price is.
      remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }], ...(document ? [] : [remarkLineBreaks])]}
      rehypePlugins={rehypePlugins}
      components={{
        pre: ({ children }) => <Fence open={open}>{children}</Fence>,
        table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
        code: ({ className, children, ...props }) => {
          const isBlock = /language-/.test(className ?? "");
          if (isBlock)
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          return (
            <code
              className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[0.85em] text-action"
              {...props}
            >
              {children}
            </code>
          );
        },
        a: ({ children, href, ...props }) => {
          const cite = citationIndex(href);
          if (cite) return <CitationChip n={cite} />;
          return (
            <a target="_blank" rel="noreferrer" href={href} {...props}>
              {children}
            </a>
          );
        },
      }}
    >
      {children}
    </ReactMarkdown>
  );
});
