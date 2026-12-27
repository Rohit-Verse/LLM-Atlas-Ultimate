/**
 * A call in Chat that waits for a yes, in words: what it would do, and where.
 *
 * A connector's tool was named by its server, so that name is quoted and never
 * made to sound like Atlas's own. Pure.
 */
import type { ApprovalText } from "@/lib/code/approval-text";
import { describeSiteAsk, type SiteAsk } from "@/lib/computer/words";
import type { PendingApproval } from "@/lib/mcp/approval";
import { MODULES } from "@/lib/modules";

const words = (name: string) =>
  name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

function object(args: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(args);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** One line each: "To: anna@example.com". What cannot be read as fields is shown as it came. */
function fields(args: string): string | undefined {
  const o = object(args);
  if (!o) return args === "(no arguments)" ? undefined : args || undefined;
  const lines = Object.entries(o)
    .filter(([, v]) => v !== null && v !== "")
    .map(([k, v]) => `${sentence(words(k))}: ${text(v)}`);
  return lines.length ? lines.join("\n") : undefined;
}

function ofAtlas(p: PendingApproval): ApprovalText {
  const a = object(p.args) ?? {};
  if (p.toolName === "chrome") return describeSiteAsk(a as unknown as SiteAsk);
  if (p.toolName === "atlas_open") {
    const page = MODULES.find((m) => m.id === a.module)?.label ?? sentence(String(a.module ?? "another"));
    return { title: `Open the ${page} page?`, note: typeof a.reason === "string" ? a.reason : undefined, always: "Always let Atlas open pages" };
  }
  if (p.toolName === "atlas_prompt" && a.command === "save") {
    return {
      title: `Save “${text(a.title ?? a.prompt_id ?? "this prompt")}” to your prompts?`,
      detail: typeof a.body === "string" ? a.body : undefined,
      note: "One that is there already gets a new version, and the old one is kept.",
      always: "Always let Atlas save prompts",
    };
  }
  return { title: `Let Atlas use ${p.description.toLowerCase()}?`, detail: fields(p.args), always: "Always allow this" };
}

export function describeChatApproval(p: PendingApproval): ApprovalText {
  if (p.surface === "atlas") return ofAtlas(p);
  return {
    title: `Use “${sentence(words(p.tool))}” in ${p.connectorName}?`,
    detail: fields(p.args),
    // The server's own word, so it is passed on as that and changes nothing.
    note: p.readOnlyHint ? `${p.connectorName} says this only reads. It uses your real account.` : "This acts on your real account.",
    always: "Always allow this tool",
  };
}
