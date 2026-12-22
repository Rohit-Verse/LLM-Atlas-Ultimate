import type { ChatMessage, Conversation } from "./types";

function stamp(ts: number): string {
  return new Date(ts).toISOString();
}

/** Render the active path as a portable Markdown transcript. */
export function toMarkdown(conv: Conversation, messages: ChatMessage[]): string {
  const lines: string[] = [`# ${conv.title}`, "", `_Exported ${stamp(Date.now())}_`, ""];
  for (const m of messages) {
    const who = m.role === "user" ? "You" : m.model || "Atlas";
    lines.push(`## ${who}`, "");
    if (m.reasoning?.trim()) {
      lines.push("> **Reasoning**", "", ...m.reasoning.trim().split("\n").map((l) => `> ${l}`), "");
    }
    lines.push(m.content || "_(empty)_", "");
    if (m.sources?.length) {
      lines.push("**Sources**", "");
      m.sources.forEach((s, i) => lines.push(`${i + 1}. [${s.title}](${s.url})`));
      lines.push("");
    }
    if (m.attachments?.length) {
      lines.push(`_Attachments: ${m.attachments.map((a) => a.name).join(", ")}_`, "");
    }
  }
  return lines.join("\n");
}

/** Serialize the conversation + active path as JSON. */
export function toJSON(conv: Conversation, messages: ChatMessage[]): string {
  return JSON.stringify(
    {
      conversation: conv,
      exportedAt: new Date().toISOString(),
      messages: messages.map((m) => ({
        role: m.role,
        model: m.model,
        content: m.content,
        reasoning: m.reasoning,
        sources: m.sources,
        promptTokens: m.promptTokens,
        completionTokens: m.completionTokens,
        createdAt: m.createdAt,
      })),
    },
    null,
    2,
  );
}

/** Trigger a client-side download. */
export function downloadText(filename: string, text: string, mime = "text/plain") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "chat"
  );
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Only links a reader can follow safely; anything else is shown as text. */
const safeHref = (url: string) => (/^https?:\/\//i.test(url) ? escapeHtml(url) : null);

const EXPORT_CSS = `
:root{--bg:#fbfbfa;--fg:#1b1b1a;--muted:#6b6b68;--border:#e4e3df;--surface:#f2f1ee;--accent:#c4612b}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--fg:#ecebe7;--muted:#9a9993;--border:#2c2c2a;--surface:#1d1d1b;--accent:#e08a57}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1rem 4rem}
header h1{font-size:1.6rem;line-height:1.25;margin:0 0 .25rem}
header p{color:var(--muted);font-size:.85rem;margin:0 0 2rem}
.turn{margin:0 0 2rem}
.who{font-size:.75rem;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin-bottom:.35rem}
.user .body{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:.6rem .9rem}
.body>:first-child{margin-top:0}.body>:last-child{margin-bottom:0}
a{color:var(--accent)}
pre{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:.8rem 1rem;overflow:auto;font-size:.85rem;line-height:1.5}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
:not(pre)>code{background:var(--surface);border-radius:5px;padding:.1em .35em}
table{border-collapse:collapse;display:block;overflow:auto;margin:1rem 0}
th,td{border:1px solid var(--border);padding:.35rem .6rem;text-align:left}
blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid var(--border);color:var(--muted)}
details{margin:0 0 .6rem;color:var(--muted);font-size:.9rem}
details pre{white-space:pre-wrap}
.sources{font-size:.85rem;color:var(--muted);margin-top:.75rem}
.sources ol{margin:.25rem 0 0;padding-left:1.25rem}
.files{font-size:.85rem;color:var(--muted)}
img{max-width:100%;border-radius:10px}
footer{color:var(--muted);font-size:.75rem;border-top:1px solid var(--border);padding-top:1rem;margin-top:3rem}
`;

/**
 * The conversation as one HTML file that opens anywhere, offline, forever.
 *
 * Self-contained: styles are inline and generated images are embedded as the
 * data URLs they already are, so nothing is fetched when it opens. The answer
 * markdown is rendered by `render`, injected so this stays pure and testable;
 * the caller passes the same renderer the app uses, which escapes raw HTML in
 * model output rather than passing it through.
 */
export function toHtml(
  conv: Conversation,
  messages: ChatMessage[],
  render: (markdown: string) => string,
  modelName: (id?: string) => string = (id) => id || "Atlas",
): string {
  const turns = messages
    .filter((m) => !m.folded || m.content)
    .map((m) => {
      const user = m.role === "user";
      const who = user ? "You" : modelName(m.model);
      const reasoning =
        !user && m.reasoning?.trim()
          ? `<details><summary>Reasoning</summary><pre>${escapeHtml(m.reasoning.trim())}</pre></details>`
          : "";
      const body = user
        ? `<p>${escapeHtml(m.content).replace(/\n/g, "<br>")}</p>`
        : render(m.content || "");
      const images = (m.attachments ?? [])
        .filter((a) => a.kind === "image" && a.dataUrl?.startsWith("data:image/"))
        .map((a) => `<img src="${escapeHtml(a.dataUrl!)}" alt="${escapeHtml(a.name)}">`)
        .join("");
      const files = (m.attachments ?? []).filter((a) => !(a.kind === "image" && a.dataUrl));
      const attached = files.length
        ? `<p class="files">Attached: ${files.map((a) => escapeHtml(a.name)).join(", ")}</p>`
        : "";
      const sources = m.sources?.length
        ? `<div class="sources">Sources<ol>${m.sources
            .map((s) => {
              const href = safeHref(s.url);
              const title = escapeHtml(s.title || s.url);
              return `<li>${href ? `<a href="${href}" rel="noopener noreferrer">${title}</a>` : title}</li>`;
            })
            .join("")}</ol></div>`
        : "";
      return `<section class="turn ${user ? "user" : "assistant"}"><div class="who">${escapeHtml(who)}</div>${reasoning}<div class="body">${body}${images}</div>${attached}${sources}</section>`;
    })
    .join("\n");
  const title = escapeHtml(conv.title || "Conversation");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${EXPORT_CSS}</style></head>
<body><main><header><h1>${title}</h1><p>Exported ${escapeHtml(new Date().toLocaleString())} from LLM Atlas</p></header>
${turns}
<footer>${messages.length} messages</footer></main></body></html>`;
}
