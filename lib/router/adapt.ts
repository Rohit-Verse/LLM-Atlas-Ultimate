/**
 * Getting past a route that rejects one field.
 *
 * "OpenAI-compatible" hides a lot of disagreement about the request body, and
 * it varies per model within one provider: this one has no `stream_options`,
 * that one only takes the default `temperature`, another wants the output limit
 * under a new name. Each answers 400 with the field's name in it. Giving up on
 * the route there loses a model that works, so the request is made again
 * without the thing it objected to, and what was learned is kept for next time.
 *
 * Pure apart from the memory at the bottom, which is per server instance.
 */

export interface RouteQuirks {
  /** Body fields this route refuses. */
  omit: readonly string[];
  /** Wants the output limit as `max_completion_tokens`. */
  completionTokens?: boolean;
  /** An output limit that fits this request. Depends on its size, so it is not remembered. */
  maxTokens?: number;
  /** Whether to send the model's earlier reasoning back. Unset: the provider's usual answer. */
  reasoning?: "send" | "omit";
  /** Thinks whatever it is told, and refuses to be told not to. */
  mustThink?: boolean;
}

export const NO_QUIRKS: RouteQuirks = { omit: [] };

/** Fields a request can do without. Losing one changes the answer a little, or not at all. */
const OPTIONAL = [
  "stream_options",
  "temperature",
  "top_p",
  "top_k",
  "seed",
  "frequency_penalty",
  "presence_penalty",
  "reasoning_effort",
  "reasoning_budget",
  "chat_template_kwargs",
  "reasoning",
  "tool_choice",
  "cache_control",
  "output_config",
  "thinking",
];

/** Below this there is no room for an answer: the conversation is too long, not the limit. */
const MIN_OUTPUT = 512;

const REASONING_NAMED = /\breasoning_(?:content|details)\b|\bthought_signature\b|\b(?:thinking|thought)\W{0,2}[ _](?:block|signature)/i;

function carriesReasoning(sent: Record<string, unknown>): boolean {
  return (
    Array.isArray(sent.messages) &&
    sent.messages.some(
      (m) =>
        m &&
        (m.reasoning_content ||
          m.reasoning_details ||
          m.reasoning ||
          (Array.isArray(m.content) && m.content.some((b: { type?: string } | null) => /thinking$/.test(b?.type ?? "")))),
    )
  );
}

/**
 * The output limit a "too many tokens" error leaves room for, or null when it
 * does not say, or when even a short answer would not fit.
 */
export function fittingMaxTokens(text: string, asked: number): number | null {
  const read = (...res: RegExp[]): number => {
    for (const re of res) {
      const m = re.exec(text);
      if (m) return Number(m[1].replace(/[,_]/g, ""));
    }
    return NaN;
  };
  const window = read(/max(?:imum)? context (?:length|window)\D{0,30}([\d,]+)/i);
  const input = read(
    /([\d,]+)\s+(?:input tokens|in the messages|tokens? (?:in|from) (?:the|your) (?:input|prompt|messages))/i,
    /(?:request has|prompt contains(?: at least)?|input length(?: is|:| of)?)\s+([\d,]+)/i,
  );
  if (window > 0 && input > 0) {
    const room = window - input - 64;
    return room >= MIN_OUTPUT && room < asked ? room : null;
  }
  const limit = read(
    /max_tokens: [\d,]+ > ([\d,]+),? which is the maximum/i,
    /max_(?:completion_|output_)?tokens\D{0,80}?(?:less than or equal to|at most|no more than|<=|≤|maximum(?: allowed)?(?: value)?(?: is| of|:)?|cannot exceed|must not exceed|up to)\s*([\d,]+)/i,
  );
  return limit >= MIN_OUTPUT && limit < asked ? limit : null;
}

/** How to make the same request acceptable, or null when the error is about something else. */
export function adaptRequest(
  status: number,
  text: string,
  sent: Record<string, unknown>,
  quirks: RouteQuirks,
): RouteQuirks | null {
  if (status !== 400 && status !== 422) return null;

  if (!quirks.mustThink && /\breasoning is (mandatory|required)|(reasoning|thinking) cannot be disabled/i.test(text)) return { ...quirks, mustThink: true };

  if (quirks.reasoning === undefined && REASONING_NAMED.test(text)) {
    return { ...quirks, reasoning: carriesReasoning(sent) ? "omit" : "send" };
  }

  const cap = Number(sent.max_tokens ?? sent.max_completion_tokens);
  if (cap > 0) {
    if (
      !quirks.completionTokens &&
      sent.max_tokens !== undefined &&
      /max_completion_tokens/.test(text) &&
      /unsupported|not supported|instead/i.test(text)
    ) {
      return { ...quirks, completionTokens: true };
    }
    const fit = quirks.maxTokens === undefined ? fittingMaxTokens(text, cap) : null;
    if (fit !== null) return { ...quirks, maxTokens: fit };
  }

  // Stands on each tool, not at the top. A gateway in between may not know it.
  if (/eager_input_streaming/.test(text) && !quirks.omit.includes("eager_input_streaming")) {
    return { ...quirks, omit: [...quirks.omit, "eager_input_streaming"] };
  }

  const named = OPTIONAL.filter((f) => f in sent && new RegExp(`\\b${f}\\b`, "i").test(text));
  return named.length ? { ...quirks, omit: [...quirks.omit, ...named] } : null;
}

// ── Memory ──────────────────────────────────────────────────────────────────

const remembered = new Map<string, RouteQuirks>();

export function quirksFor(route: { provider: string; model: string }): RouteQuirks {
  return remembered.get(`${route.provider}:${route.model}`) ?? NO_QUIRKS;
}

/** Keep what a route turned out to need, once a request made that way has worked. */
export function rememberQuirks(route: { provider: string; model: string }, quirks: RouteQuirks): void {
  const { maxTokens: _perRequest, ...lasting } = quirks;
  if (!lasting.omit.length && !lasting.completionTokens && !lasting.reasoning && !lasting.mustThink) return;
  remembered.set(`${route.provider}:${route.model}`, lasting);
}

export function forgetQuirks(): void {
  remembered.clear();
}
