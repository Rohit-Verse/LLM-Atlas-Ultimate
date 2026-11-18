"use client";

import { getModelById } from "@/lib/catalog";
import { downloadText, slugify, toHtml } from "@/lib/chat/export";
import type { ChatMessage, Conversation } from "@/lib/chat/types";

/**
 * Download the conversation as one self-contained HTML file.
 *
 * The markdown renderer is loaded on demand: the export is rare, and
 * `react-dom/server` has no business in the chat page's first load. Raw HTML in
 * model output is escaped, not rendered (react-markdown's default without
 * `rehype-raw`), so an exported reply cannot carry a script into the file.
 */
export async function exportHtml(conv: Conversation, messages: ChatMessage[]): Promise<void> {
  const [{ createElement }, { renderToStaticMarkup }, { default: ReactMarkdown }, { default: remarkGfm }] =
    await Promise.all([
      import("react"),
      import("react-dom/server"),
      import("react-markdown"),
      import("remark-gfm"),
    ]);
  const render = (md: string) =>
    renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, md));
  const html = toHtml(conv, messages, render, (id) => (id ? (getModelById(id)?.name ?? id) : "Atlas"));
  downloadText(`${slugify(conv.title)}.html`, html, "text/html");
}
