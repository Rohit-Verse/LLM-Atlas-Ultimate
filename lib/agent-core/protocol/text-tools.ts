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

import { isPlainObject, parseIntactJson, repairEscapes, repairToolArguments, tryJson } from "./loose-json";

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
  /**
   * A JSON object, except when the model's could not be read without guessing:
   * then it is the text as written, for the caller to refuse and explain. A
   * file cut off halfway must never look like a complete call.
   */
  arguments: string;
}

export interface ParsedChunk {
  /** Text safe to show now. */
  text: string;
  calls: ParsedToolCall[];
  /** A block has opened that calls this tool. Said once, before the call itself. */
  opening?: string;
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
    "When an argument is long or has several lines, such as a file's contents or code, use this form instead. Write the text exactly as it should be, with no escaping:",
    "",
    OPEN,
    `${FN_OPEN}<tool name>>`,
    "<parameter=<name>>",
    "the text, as it is",
    "</parameter>",
    FN_CLOSE,
    CLOSE,
    "",
    "Rules:",
    "- A block holds one call and nothing else.",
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
 * A past call as the model is asked to write it: parameter tags when an argument
 * has several lines, JSON otherwise. Its own history is the strongest example
 * it gets of which form to use.
 */
function renderCall(name: string, args: Record<string, unknown>): string {
  const long = Object.values(args).some((v) => typeof v === "string" && v.includes("\n"));
  if (!long) return `${OPEN}\n${JSON.stringify({ name, arguments: args })}\n${CLOSE}`;
  const params = Object.entries(args).map(
    ([k, v]) => `<parameter=${k}>\n${typeof v === "string" ? v : JSON.stringify(v)}\n</parameter>`,
  );
  return [OPEN, `${FN_OPEN}${name}>`, ...params, FN_CLOSE, CLOSE].join("\n");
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
        return renderCall(c.function.name, JSON.parse(repairToolArguments(c.function.arguments).arguments));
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

// ── Reading calls back out ──────────────────────────────────────────────────

/** A call as found, before its name and arguments are checked. */
interface FoundCall {
  name: string;
  /** An object, or the text itself when it could not be read as one. */
  arguments: unknown;
}

/** What a tool's schema says one of its parameters is. */
type ParamType = (tool: string, param: string) => string | undefined;

interface ReadContext {
  /** The block was closed. When false the reply ended inside it. */
  finished: boolean;
  paramType: ParamType;
}

/**
 * One way of writing calls into an answer.
 *
 * The first is what `renderToolPrompt` asks for. The rest are the native
 * formats of open model families, which reach us as plain text whenever the
 * host serving the model has no parser for it. A turn that ends in raw markup
 * is one of the commonest ways an open model "does nothing".
 */
interface Envelope {
  open: string;
  close: readonly string[];
  /** Part of the body that the opening tag swallowed. */
  lead?: string;
  read(body: string, ctx: ReadContext): FoundCall[] | null;
}

/**
 * Parameter tags: `<parameter=key>`, `<parameter name="key">` or
 * `<arg_key>key</arg_key><arg_value>`. The value is taken as it was written
 * when the schema says it is text, because it is often code: trimming it would
 * lose the indentation an edit has to match, and reading `{"a":1}` as an object
 * would rewrite a JSON file. Null when a value was cut off.
 */
function readParameters(inner: string, tool: string, ctx: ReadContext): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  const re =
    /<parameter(?:=|\s+name=)["']?([^"'>\s]+)["']?[^>]*>([\s\S]*?)(<\/parameter>|(?=<parameter[=\s])|$)|<arg_key>\s*([\s\S]*?)\s*<\/arg_key>\s*<arg_value>([\s\S]*?)(<\/arg_value>|(?=<arg_key>)|$)/g;
  for (let m = re.exec(inner); m; m = re.exec(inner)) {
    const key = m[1] ?? m[4];
    const raw = m[2] ?? m[5] ?? "";
    // The reply ended inside this value.
    if (!(m[3] ?? m[6]) && re.lastIndex >= inner.length && !ctx.finished) return null;
    const type = ctx.paramType(tool, key);
    const text = raw.includes("\n") ? raw.replace(/^[ \t]*\r?\n/, "").replace(/\r?\n[ \t]*$/, "") : raw.trim();
    let value: unknown = text;
    if (type !== "string" && /^\s*(-?\d|true\s*$|false\s*$|null\s*$|[{["])/.test(text)) {
      value = tryJson(text.trim()) ?? text;
    }
    out[key] = value;
    if (m[0] === "") re.lastIndex++;
  }
  return out;
}

const HAS_PARAMETERS = /<parameter[=\s]|<arg_key>/;

/** Arguments after a name: JSON, parameter tags, or nothing. */
function readArguments(inner: string, tool: string, ctx: ReadContext): unknown {
  const body = inner.trim();
  if (!body) return ctx.finished ? {} : body;
  if (HAS_PARAMETERS.test(body)) return readParameters(inner, tool, ctx) ?? inner;
  return parseIntactJson(body, ctx.finished) ?? body;
}

/** `NAME>…`: what follows `<function=`. */
function readFunction(body: string, ctx: ReadContext): FoundCall | null {
  const gt = body.indexOf(">");
  const name = (gt >= 0 ? body.slice(0, gt) : body).trim().replace(/^["']|["']$/g, "");
  if (!name || /\s/.test(name)) return null;
  return { name, arguments: readArguments(gt >= 0 ? body.slice(gt + 1) : "", name, ctx) };
}

/** Split `body` at each `open`, each piece ending at `close` where there is one. */
function pieces(body: string, open: string, close: string): { text: string; closed: boolean }[] {
  return body
    .split(open)
    .slice(1)
    .map((p) => {
      const end = p.indexOf(close);
      return { text: end >= 0 ? p.slice(0, end) : p, closed: end >= 0 };
    });
}

/** The OpenAI shape, or a near relative of it. */
function readJsonCalls(value: unknown): FoundCall[] | null {
  const list = Array.isArray(value) ? value : [value];
  const calls: FoundCall[] = [];
  for (const item of list) {
    if (!isPlainObject(item)) return null;
    if (Array.isArray(item.tool_calls)) {
      const nested = readJsonCalls(item.tool_calls);
      if (!nested) return null;
      calls.push(...nested);
      continue;
    }
    // Some models nest the OpenAI shape: {"function": {"name", "arguments"}}.
    const fn = isPlainObject(item.function) ? item.function : item;
    const name = [fn.name, item.tool, item.tool_name, item.function].find((n) => typeof n === "string") as
      | string
      | undefined;
    if (!name) return null;
    calls.push({
      name,
      arguments: fn.arguments ?? fn.parameters ?? fn.args ?? fn.input ?? item.arguments ?? item.parameters ?? {},
    });
  }
  return calls.length ? calls : null;
}

/** The name in a JSON call that could not be parsed, so its error can name it. */
function brokenJsonCall(body: string): FoundCall[] | null {
  const name = /"(?:name|tool|tool_name)"\s*:\s*"([^"\\]{1,80})"/.exec(body);
  if (!name) return null;
  const args = /"(?:arguments|parameters|args|input)"\s*:\s*/.exec(body);
  return [{ name: name[1], arguments: args ? body.slice(args.index + args[0].length) : body }];
}

function readFunctions(body: string, ctx: ReadContext): FoundCall[] | null {
  const found = pieces(body, FN_OPEN, FN_CLOSE).map((p) =>
    readFunction(p.text, { ...ctx, finished: ctx.finished || p.closed }),
  );
  return found.length && found.every(Boolean) ? (found as FoundCall[]) : null;
}

/** `<invoke name="x">…</invoke>`, the format of MiniMax, DeepSeek 3.2+ and Claude. */
function readInvokes(body: string, ctx: ReadContext): FoundCall[] | null {
  const found: FoundCall[] = [];
  for (const p of pieces(body.replaceAll("｜DSML｜", ""), "<invoke", "</invoke>")) {
    const head = /^\s+name=["']?([^"'>\s]+)["']?[^>]*>/.exec(p.text);
    if (!head) return null;
    found.push({
      name: head[1],
      arguments: readArguments(p.text.slice(head[0].length), head[1], { ...ctx, finished: ctx.finished || p.closed }),
    });
  }
  return found.length ? found : null;
}

/** The contents of a `<tool_call>` block, whichever family wrote it. */
function readToolCall(body: string, ctx: ReadContext): FoundCall[] | null {
  const brace = body.search(/[{[]/);
  const fn = body.indexOf(FN_OPEN);
  if (fn >= 0 && (brace < 0 || fn < brace)) return readFunctions(body, ctx);
  if (/^\s*<invoke\b/.test(body)) return readInvokes(body, ctx);
  // GLM: the name on its own, then key and value tags.
  const glm = /^\s*([\w.-]+)\s*(?=<arg_key>|$)/.exec(body);
  if (glm && (ctx.finished || body.includes("<arg_key>"))) {
    return [{ name: glm[1], arguments: readArguments(body.slice(glm[0].length), glm[1], ctx) }];
  }
  const v = parseIntactJson(body, ctx.finished);
  return v === undefined ? brokenJsonCall(body) : readJsonCalls(v);
}

const ENVELOPES: readonly Envelope[] = [
  // Hermes, and what `renderToolPrompt` teaches. Qwen and GLM share the tag.
  { open: OPEN, close: [CLOSE], read: readToolCall },
  { open: FN_OPEN, close: [FN_CLOSE], lead: FN_OPEN, read: readFunctions },
  ...["<minimax:tool_call>", "<function_calls>", "<｜DSML｜function_calls>", "<｜DSML｜tool_calls>"].map((open) => ({
    open,
    close: [open.replace("<", "</")],
    read: readInvokes,
  })),
  { open: "<invoke name=", close: ["</invoke>"], lead: "<invoke name=", read: readInvokes },
  {
    // Kimi: functions.NAME:INDEX, then JSON.
    open: "<|tool_calls_section_begin|>",
    close: ["<|tool_calls_section_end|>"],
    read: (body, ctx) => {
      const found = pieces(body, "<|tool_call_begin|>", "<|tool_call_end|>").map((p) => {
        const [id, args = ""] = p.text.split("<|tool_call_argument_begin|>");
        const name = id.trim().replace(/^functions\./, "").replace(/:\d+$/, "");
        return { name, arguments: readArguments(args, name, { ...ctx, finished: ctx.finished || p.closed }) };
      });
      return found.length ? found : null;
    },
  },
  {
    // DeepSeek V3 and R1: function<sep>NAME, then JSON in a fence. V3.1: NAME<sep>JSON.
    open: "<｜tool▁calls▁begin｜>",
    close: ["<｜tool▁calls▁end｜>"],
    read: (body, ctx) => {
      const found = pieces(body, "<｜tool▁call▁begin｜>", "<｜tool▁call▁end｜>").map((p) => {
        const [kind, rest = ""] = p.text.split("<｜tool▁sep｜>");
        const named = kind.trim() !== "function";
        const line = rest.indexOf("\n");
        const name = named ? kind.trim() : (line >= 0 ? rest.slice(0, line) : rest).trim();
        const args = named ? rest : line >= 0 ? rest.slice(line) : "";
        return { name, arguments: readArguments(args, name, { ...ctx, finished: ctx.finished || p.closed }) };
      });
      return found.length ? found : null;
    },
  },
  {
    // Mistral: a JSON array, or NAME[ARGS]JSON. It has no closing tag.
    open: "[TOOL_CALLS]",
    close: [],
    read: (body) => {
      const named = /^\s*([\w.-]+)\s*(?:\[CALL_ID\][^[]*)?\[ARGS\]/.exec(body);
      if (named) return [{ name: named[1], arguments: parseIntactJson(body.slice(named[0].length), false) ?? body.slice(named[0].length) }];
      const v = parseIntactJson(body, false);
      return v === undefined ? brokenJsonCall(body) : readJsonCalls(v);
    },
  },
  {
    // Llama.
    open: "<|python_tag|>",
    close: ["<|eom_id|>", "<|eot_id|>"],
    read: (body) => {
      const v = parseIntactJson(body, false);
      return v === undefined ? brokenJsonCall(body) : readJsonCalls(v);
    },
  },
];

const OPENS = ENVELOPES.map((e) => e.open);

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
  /** The tools the caller actually offered. */
  tools: readonly TextToolDef[];
  /**
   * The offered name a written one stands for, or null. Lets a call spelled
   * another product's way through to where it can be put right.
   */
  resolveName?: (name: string) => string | null;
  /**
   * Accept a name nobody offered, so the caller can answer it. Right when the
   * model was told to use this protocol; otherwise a block naming an unknown
   * tool stays text, as it may be an answer *about* tool calls.
   */
  anyName?: boolean;
  newId?: () => string;
}

/** Keys a JSON call can start with. Anything else is an answer, and is let through at once. */
const CALL_KEYS = new Set(["name", "tool", "tool_name", "function", "type", "id", "arguments", "parameters", "args", "tool_calls"]);

/**
 * Incremental parser: feed it the reply as it streams, get back the text that is
 * safe to show and any complete tool calls.
 *
 * Text is passed through immediately except for the few characters that might be
 * the start of an envelope, so a normal answer streams exactly as it did. A
 * reply that starts with JSON is held only for as long as it still reads like a
 * call.
 */
export function createTextToolParser(opts: TextToolParserOptions) {
  const names = opts.tools.map((t) => t.function.name);
  const resolve = opts.resolveName ?? ((n: string) => (names.includes(n) ? n : null));
  const newId = opts.newId ?? newToolCallId;
  const paramType: ParamType = (tool, param) => {
    const real = resolve(tool);
    const props = opts.tools.find((t) => t.function.name === real)?.function.parameters?.properties as
      | Record<string, { type?: unknown }>
      | undefined;
    const type = props?.[param]?.type;
    return typeof type === "string" ? type : undefined;
  };

  let mode: "start" | "text" | "lead" | Envelope = "start";
  let buf = "";
  let sawCall = false;
  let announced = false;

  /** Check what was found. Null when any of it is not a call. */
  const accept = (found: FoundCall[] | null): ParsedToolCall[] | null => {
    if (!found) return null;
    const calls: ParsedToolCall[] = [];
    for (const f of found) {
      const name = resolve(f.name) ? f.name : opts.anyName && /^[\w.:/-]{1,80}$/.test(f.name) ? f.name : null;
      if (!name) return null;
      let args = f.arguments;
      if (typeof args === "string") {
        const v = tryJson(args) ?? tryJson(repairEscapes(args));
        // Encoded twice.
        const inner = typeof v === "string" ? parseIntactJson(v) : v;
        args = isPlainObject(inner) ? inner : args;
      }
      if (args == null) args = {};
      if (typeof args !== "string" && !isPlainObject(args)) return null;
      calls.push({ id: newId(), name, arguments: typeof args === "string" ? args : JSON.stringify(args) });
    }
    return calls;
  };

  /** Whether a reply that opened with `{` can still turn out to be a call. */
  const mayBeCall = (s: string): boolean => {
    const key = /^(?:```(?:json)?\s*)?\[?\s*\{\s*"([^"]*)("?)/.exec(s);
    if (!key) return true;
    if (key[2] ? !CALL_KEYS.has(key[1]) : ![...CALL_KEYS].some((k) => k.startsWith(key[1]))) return false;
    const name = /^(?:```(?:json)?\s*)?\[?\s*\{\s*"(?:name|tool|tool_name)"\s*:\s*"([^"]*)"/.exec(s);
    return !name || !!resolve(name[1]) || !!opts.anyName;
  };

  /** The tool an open block is calling, as soon as its name can be read. */
  const openingName = (body: string): string | null => {
    const m =
      /"(?:name|tool|tool_name)"\s*:\s*"([^"\\]{1,80})"/.exec(body) ??
      /<function=["']?([\w.:-]+)["']?>/.exec(body) ??
      /<(?:｜DSML｜)?invoke\s+name=["']([^"']+)["']/.exec(body) ??
      /^\s*(?:functions\.)?([\w.-]+)(?::\d+)?\s*(?:<arg_key>|<\|tool_call_argument_begin\|>|\[ARGS\]|<｜tool▁sep｜>\s*\{)/.exec(
        body.replace(/^\s*(?:<\|tool_call_begin\|>|<｜tool▁call▁begin｜>)/, ""),
      );
    return m && (resolve(m[1]) || opts.anyName) ? m[1] : null;
  };

  const step = (final: boolean): ParsedChunk => {
    let text = "";
    let opening: string | undefined;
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
        if (!mayBeCall(buf.trimStart())) {
          mode = "text";
          continue;
        }
        if (!final) break;
        const v = parseIntactJson(buf);
        const parsed = accept(v === undefined ? brokenJsonCall(buf) : readJsonCalls(v));
        if (parsed) emitCalls(parsed);
        else text += buf;
        buf = "";
        break;
      }

      if (mode === "text") {
        let at = -1;
        let hit: Envelope | null = null;
        for (const e of ENVELOPES) {
          const i = buf.indexOf(e.open);
          if (i >= 0 && (at < 0 || i < at)) {
            at = i;
            hit = e;
          }
        }
        if (!hit) {
          const hold = final ? 0 : heldSuffix(buf, OPENS);
          emitText(buf.slice(0, buf.length - hold));
          buf = buf.slice(buf.length - hold);
          break;
        }
        emitText(buf.slice(0, at));
        buf = buf.slice(at + hit.open.length);
        mode = hit;
        announced = false;
        continue;
      }

      const env: Envelope = mode;
      let end = -1;
      let closer = "";
      for (const c of env.close) {
        const i = buf.indexOf(c);
        if (i >= 0 && (end < 0 || i < end)) {
          end = i;
          closer = c;
        }
      }
      // A model that forgets the closing tag usually opens the next call or
      // simply stops; both end the block.
      const next = buf.indexOf(env.open);
      const cut = end >= 0 && (next < 0 || end < next) ? end : next >= 0 ? next : final ? buf.length : -1;
      if (cut < 0) {
        if (!announced) {
          const name = openingName((env.lead ?? "") + buf);
          if (name) {
            announced = true;
            opening = name;
          }
        }
        break;
      }
      const body = buf.slice(0, cut);
      const closed = cut === end;
      // Cut off by the end of the reply: whatever it held may be half of it.
      const finished = closed || cut === next;
      const parsed = accept(env.read((env.lead ?? "") + body, { finished, paramType }));
      if (parsed) emitCalls(parsed);
      else text += `${env.open}${body}${closed ? closer : ""}`;
      buf = buf.slice(closed ? cut + closer.length : cut);
      mode = "text";
      if (final && !buf) break;
    }
    return { text, calls, ...(opening ? { opening } : {}) };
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
