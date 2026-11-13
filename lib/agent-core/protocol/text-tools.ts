/**
 * Tool calling over plain text.
 *
 * Native function calling is a property of a route, not of a model: the same
 * open weights accept `tools` on one host and answer 400 on another. Until now a
 * rejection meant the turn ran with no tools at all, which for an agent is the
 * same as not running. This module is the fallback that keeps it running — tool
 * definitions go into the prompt, and calls are read back out of the reply.
 *
 * The envelope is the Hermes one (`<tool_call>{json}</tool_call>`), chosen
 * because it is the format most open-weight chat models were tuned on, so it is
 * the one they produce with the least coaxing.
 *
 * Pure: no fetch, no catalog, no React. Applied by `lib/router/index.ts`.
 */

/** Structural twin of the router's `ToolDef`, kept local so this stays dependency-free. */
export interface TextToolDef {
  type: "function";
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

/** Structural twin of the router's `ChatMessage`. */
export interface TextMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  name?: string;
}

export interface ParsedToolCall {
  id: string;
  name: string;
  /** Always a valid JSON object string. */
  arguments: string;
}

export interface ParsedChunk {
  /** Text safe to show now. */
  text: string;
  calls: ParsedToolCall[];
}

const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";
const FN_OPEN = "<function=";
const FN_CLOSE = "</function>";
const RESPONSE_OPEN = "<tool_response";

export function newToolCallId(): string {
  let s = "";
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 12; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `call_${s}`;
}

/** The instructions appended to the system prompt in text mode. */
export function renderToolPrompt(tools: readonly TextToolDef[]): string {
  const defs = tools
    .map((t) =>
      JSON.stringify({
        name: t.function.name,
        description: t.function.description ?? "",
        parameters: t.function.parameters ?? { type: "object", properties: {} },
      }),
    )
    .join("\n");
  return [
    "# Tools",
    "",
    "You can call tools. To call one, write a block in exactly this form:",
    "",
    OPEN,
    '{"name": "<tool name>", "arguments": {<arguments as JSON>}}',
    CLOSE,
    "",
    "Rules:",
    "- The block must contain one JSON object with `name` and `arguments`, and nothing else.",
    "- You may write several blocks in a row to call several tools.",
    "- After your tool calls, stop writing. The results come back to you in <tool_response> blocks.",
    "- Never write a <tool_response> block yourself, and never invent a result.",
    "- When you have what you need, answer normally with no tool_call block.",
    "",
    "Available tools, one JSON definition per line:",
    "<tools>",
    defs,
    "</tools>",
  ].join("\n");
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" && (p as { type?: string }).type === "text" ? String((p as { text?: unknown }).text ?? "") : ""))
      .join("");
  }
  return String(content);
}

/**
 * Rewrite an OpenAI-shaped transcript so it needs no native tool support.
 *
 * Assistant `tool_calls` become `<tool_call>` blocks in the assistant's text;
 * `role: "tool"` results become `<tool_response>` blocks in a user message.
 * Consecutive results are merged into one user message, because several hosts
 * reject two user turns in a row.
 */
export function toTextTranscript<M extends TextMessage>(
  messages: readonly M[],
  tools: readonly TextToolDef[],
): M[] {
  const manual = renderToolPrompt(tools);
  const out: M[] = [];
  const names = new Map<string, string>();
  let manualPlaced = false;

  for (const m of messages) {
    if (m.role === "system" && !manualPlaced) {
      manualPlaced = true;
      const base = textOf(m.content);
      out.push({ ...m, content: base ? `${base}\n\n${manual}` : manual });
      continue;
    }

    if (m.role === "assistant" && m.tool_calls?.length) {
      const blocks = m.tool_calls.map((c) => {
        names.set(c.id, c.function.name);
        const args = safeArgs(c.function.arguments);
        return `${OPEN}\n${JSON.stringify({ name: c.function.name, arguments: JSON.parse(args) })}\n${CLOSE}`;
      });
      const text = textOf(m.content);
      const { tool_calls: _calls, ...rest } = m;
      out.push({ ...(rest as M), content: [text, ...blocks].filter(Boolean).join("\n") });
      continue;
    }

    if (m.role === "tool") {
      const name = names.get(m.tool_call_id ?? "") ?? m.name ?? "tool";
      const block = `<tool_response name="${name}">\n${textOf(m.content)}\n</tool_response>`;
      const prev = out[out.length - 1];
      if (prev && prev.role === "user" && typeof prev.content === "string" && prev.content.startsWith(RESPONSE_OPEN)) {
        out[out.length - 1] = { ...prev, content: `${prev.content}\n${block}` };
      } else {
        out.push({ role: "user", content: block } as M);
      }
      continue;
    }

    out.push(m);
  }

  if (!manualPlaced) out.unshift({ role: "system", content: manual } as M);
  return out;
}

// ── Argument repair ─────────────────────────────────────────────────────────

/** The first balanced `{…}` in `s`, respecting strings. Unbalanced input returns to the end. */
function firstObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return s.slice(start);
}

/** Close whatever a truncated JSON value left open. */
function closeOpen(s: string): string {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = s;
  if (inStr) out += '"';
  out = out.replace(/[,:]\s*$/, (m) => (m.trim() === ":" ? ": null" : ""));
  while (stack.length) out += stack.pop();
  return out;
}

/**
 * Parse JSON a model wrote, tolerating the mistakes open models actually make:
 * a code fence around it, prose before or after, trailing commas, and a value
 * cut off before its closing brackets.
 */
export function parseLooseJson(raw: string): unknown | undefined {
  const attempt = (s: string): unknown | undefined => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const trimmed = raw.trim().replace(/^```(?:json|JSON)?\s*/, "").replace(/```\s*$/, "").trim();
  const direct = attempt(trimmed);
  if (direct !== undefined) return direct;
  const obj = trimmed.startsWith("[") ? trimmed : firstObject(trimmed);
  if (!obj) return undefined;
  const noTrailing = obj.replace(/,\s*([}\]])/g, "$1");
  return attempt(obj) ?? attempt(noTrailing) ?? attempt(closeOpen(noTrailing));
}

/** Tool arguments as a JSON object string, repaired where possible; `{}` when hopeless. */
export function repairToolArguments(raw: string | undefined): { arguments: string; repaired: boolean; ok: boolean } {
  const s = (raw ?? "").trim();
  if (!s) return { arguments: "{}", repaired: false, ok: true };
  try {
    const v = JSON.parse(s);
    if (v && typeof v === "object" && !Array.isArray(v)) return { arguments: s, repaired: false, ok: true };
    // A string holding JSON: some models double-encode.
    if (typeof v === "string") {
      const inner = parseLooseJson(v);
      if (inner && typeof inner === "object" && !Array.isArray(inner)) {
        return { arguments: JSON.stringify(inner), repaired: true, ok: true };
      }
    }
    return { arguments: "{}", repaired: true, ok: false };
  } catch {
    const v = parseLooseJson(s);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return { arguments: JSON.stringify(v), repaired: true, ok: true };
    }
    return { arguments: "{}", repaired: true, ok: false };
  }
}

function safeArgs(raw: string | undefined): string {
  return repairToolArguments(raw).arguments;
}

// ── Reading calls back out ──────────────────────────────────────────────────

function toCalls(value: unknown, offered: ReadonlySet<string>, newId: () => string): ParsedToolCall[] | null {
  const list = Array.isArray(value) ? value : [value];
  const calls: ParsedToolCall[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") return null;
    const o = item as Record<string, unknown>;
    // Some models nest the OpenAI shape: {"function": {"name", "arguments"}}.
    const fn = (o.function && typeof o.function === "object" ? o.function : o) as Record<string, unknown>;
    const name = typeof fn.name === "string" ? fn.name : typeof o.tool === "string" ? o.tool : "";
    if (!name || !offered.has(name)) return null;
    const rawArgs = fn.arguments ?? fn.parameters ?? fn.args ?? o.arguments ?? o.parameters ?? {};
    const args = typeof rawArgs === "string" ? repairToolArguments(rawArgs).arguments : JSON.stringify(rawArgs ?? {});
    const parsed = parseLooseJson(args);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    calls.push({ id: newId(), name, arguments: JSON.stringify(parsed) });
  }
  return calls.length ? calls : null;
}

/**
 * `<parameter=key>value</parameter>` pairs, the argument dialect several open
 * model families (Qwen, Nemotron) fall back to. Values are JSON when they parse
 * as JSON — so `20` is a number and `{"a":1}` an object — and strings otherwise.
 */
function parseParameterTags(inner: string): Record<string, unknown> | null {
  const args: Record<string, unknown> = {};
  let found = false;
  const re = /<parameter=([^>\s]+)\s*>([\s\S]*?)(?:<\/parameter>|(?=<parameter=)|$)/g;
  for (let m = re.exec(inner); m; m = re.exec(inner)) {
    found = true;
    const raw = m[2].trim();
    let value: unknown = raw;
    if (/^(-?\d|true$|false$|null$|[{["])/.test(raw)) {
      try {
        value = JSON.parse(raw);
      } catch {
        value = raw;
      }
    }
    args[m[1]] = value;
  }
  return found ? args : null;
}

/** A `NAME>…` function body: its arguments are JSON, parameter tags, or nothing. */
function functionBodyToCall(body: string): { name: string; arguments: unknown } | null {
  const gt = body.indexOf(">");
  const name = (gt >= 0 ? body.slice(0, gt) : body).trim();
  if (!name) return null;
  const inner = gt >= 0 ? body.slice(gt + 1).trim() : "";
  if (!inner) return { name, arguments: {} };
  const params = parseParameterTags(inner);
  if (params) return { name, arguments: params };
  return { name, arguments: inner };
}

/** The contents of a `<tool_call>` block: a JSON call, or a nested `<function=…>`. */
function parseCallBody(body: string): unknown {
  const at = body.indexOf(FN_OPEN);
  if (at >= 0 && !body.slice(0, at).includes("{")) {
    const calls: unknown[] = [];
    for (const piece of body.slice(at).split(FN_OPEN)) {
      if (!piece.trim()) continue;
      const end = piece.indexOf(FN_CLOSE);
      const call = functionBodyToCall(end >= 0 ? piece.slice(0, end) : piece);
      if (!call) return undefined;
      calls.push(call);
    }
    return calls.length === 1 ? calls[0] : calls.length ? calls : undefined;
  }
  return parseLooseJson(body);
}

/** Longest suffix of `s` that is a proper prefix of one of `tags`. */
function heldSuffix(s: string, tags: readonly string[]): number {
  let best = 0;
  for (const tag of tags) {
    const max = Math.min(tag.length - 1, s.length);
    for (let n = max; n > best; n--) {
      if (s.endsWith(tag.slice(0, n))) {
        best = n;
        break;
      }
    }
  }
  return best;
}

export interface TextToolParserOptions {
  /** Names the caller actually offered. A block naming anything else stays text. */
  toolNames: readonly string[];
  /**
   * Also accept a reply that is nothing but a JSON call object (optionally
   * fenced). Only safe when the model was told to use the text protocol, because
   * it means holding the whole reply back until it ends.
   */
  leadingJson?: boolean;
  newId?: () => string;
}

/**
 * Incremental parser: feed it the reply as it streams, get back the text that is
 * safe to show and any complete tool calls.
 *
 * Text is passed through immediately except for the few characters that might be
 * the start of an envelope, so a normal answer streams exactly as it did.
 */
export function createTextToolParser(opts: TextToolParserOptions) {
  const offered = new Set(opts.toolNames);
  const newId = opts.newId ?? newToolCallId;
  type Mode = "start" | "text" | "call" | "fn" | "lead";
  let mode: Mode = opts.leadingJson ? "start" : "text";
  let buf = "";
  let sawCall = false;
  const TAGS = [OPEN, FN_OPEN];

  const step = (final: boolean): ParsedChunk => {
    let text = "";
    const calls: ParsedToolCall[] = [];
    const emitText = (s: string) => {
      // Whitespace between and after calls is layout, not an answer.
      if (sawCall && !s.trim()) return;
      text += s;
    };
    const emitCalls = (cs: ParsedToolCall[]) => {
      sawCall = true;
      calls.push(...cs);
    };

    for (;;) {
      if (mode === "start") {
        const lead = buf.trimStart();
        if (!lead) {
          if (final) buf = "";
          break;
        }
        if (lead.startsWith("{") || lead.startsWith("[{") || lead.startsWith("```json")) {
          mode = "lead";
          continue;
        }
        if (!final && ("```json".startsWith(lead) || "[{".startsWith(lead))) break;
        mode = "text";
        continue;
      }

      if (mode === "lead") {
        if (!final) break;
        const parsed = toCalls(parseLooseJson(buf), offered, newId);
        if (parsed) emitCalls(parsed);
        else text += buf;
        buf = "";
        break;
      }

      if (mode === "text") {
        const iCall = buf.indexOf(OPEN);
        const iFn = buf.indexOf(FN_OPEN);
        const hits = [iCall, iFn].filter((i) => i >= 0);
        if (hits.length === 0) {
          const hold = final ? 0 : heldSuffix(buf, TAGS);
          emitText(buf.slice(0, buf.length - hold));
          buf = buf.slice(buf.length - hold);
          break;
        }
        const at = Math.min(...hits);
        emitText(buf.slice(0, at));
        if (at === iCall) {
          buf = buf.slice(at + OPEN.length);
          mode = "call";
        } else {
          buf = buf.slice(at + FN_OPEN.length);
          mode = "fn";
        }
        continue;
      }

      if (mode === "call") {
        const end = buf.indexOf(CLOSE);
        // A model that forgets the closing tag usually opens the next call or
        // simply stops; both end the block.
        const next = buf.indexOf(OPEN);
        const cut = end >= 0 ? end : next >= 0 ? next : final ? buf.length : -1;
        if (cut < 0) break;
        const body = buf.slice(0, cut);
        const consumed = end >= 0 ? cut + CLOSE.length : cut;
        const parsed = toCalls(parseCallBody(body), offered, newId);
        if (parsed) emitCalls(parsed);
        else text += `${OPEN}${body}${end >= 0 ? CLOSE : ""}`;
        buf = buf.slice(consumed);
        mode = "text";
        if (final && !buf) break;
        continue;
      }

      // mode === "fn":  NAME>{json}</function>
      const end = buf.indexOf(FN_CLOSE);
      const cut = end >= 0 ? end : final ? buf.length : -1;
      if (cut < 0) break;
      const body = buf.slice(0, cut);
      const fnCall = functionBodyToCall(body);
      const parsed = fnCall ? toCalls(fnCall, offered, newId) : null;
      if (parsed) emitCalls(parsed);
      else text += `${FN_OPEN}${body}${end >= 0 ? FN_CLOSE : ""}`;
      buf = buf.slice(end >= 0 ? cut + FN_CLOSE.length : cut);
      mode = "text";
      if (final && !buf) break;
    }
    return { text, calls };
  };

  return {
    push(chunk: string): ParsedChunk {
      buf += chunk;
      return step(false);
    },
    /** End of stream: release anything held back and settle an unclosed block. */
    flush(): ParsedChunk {
      return step(true);
    },
  };
}
