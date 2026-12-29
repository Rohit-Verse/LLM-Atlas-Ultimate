// Atlas Router — a unified, OpenAI-compatible inference gateway.
// Server-only. Free routes prefer the operator's env keys; metered ones run on
// the USER's own key for that provider, passed per-request and never persisted
// or logged. A user key can stand in for a missing operator key on any
// provider, which is what makes someone's own free Groq or Z.ai tier usable.
import { PROVIDERS, PROVIDER_LIST, getModelById } from "@/lib/catalog";
import { modelAvailability, type RouteEnv } from "@/lib/catalog/availability";
import type { CatalogModel, ProviderId, ModelRoute } from "@/lib/catalog/types";
import { MAX_IMAGES_PER_TURN, readImages, type GeneratedImage } from "./images";
import { userKeyProviders, type UserKeys } from "./user-keys";
import {
  buildAnthropicBody,
  DECLINED,
  endpointFor,
  newFrameState,
  normalizeFrame,
  protocolHeaders,
  type WireProtocol,
} from "./protocol";
import { rejectsTools } from "@/lib/chat/tool-support";
import { AUTO_FREE_MODEL_ID, TIER_SIZE, agentGradeFreeModels, goodAtIndianFirst } from "@/lib/catalog/agent-tier";
import { wantsIndian } from "@/lib/language";
import { resolveToolName } from "@/lib/agent-core/call-repair";
import { adaptRequest, quirksFor, rememberQuirks, type RouteQuirks } from "./adapt";
import { createThinkSplitter, mergeReasoningDetails, replayReasoning } from "./reasoning";
import {
  createTextToolParser,
  newToolCallId,
  toTextTranscript,
  type ParsedChunk,
} from "@/lib/agent-core/protocol/text-tools";
import { dropExhausted, isScarce, lanesRunningLow, msUntilReset, noteSpend as recordLaneSpend, noteSpent } from "@/lib/quota";
import { askAgain, busyFrom, byPace, noteAnswer, noteTrouble, spentFrom, troubleFrom, troubleWith, type AskedRoute, type Busy } from "./pace";

/** A single part of a multimodal message (vision). */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  /** Plain text, or multimodal parts for vision-capable models. */
  content: string | ChatContentPart[];
  /** Assistant turns that requested tools carry the calls here. */
  tool_calls?: ToolCallRequest[];
  /** Tool-result turns reference the call they answer. */
  tool_call_id?: string;
  /** Optional name (tool messages / named function results). */
  name?: string;
  /** What the model thought before this message. Sent only where it is wanted; see `./reasoning`. */
  reasoning_content?: string;
  /** The same as signed blocks, for hosts that check them. Only valid for the model that wrote them. */
  reasoning_details?: unknown[];
}

/** An OpenAI-compatible tool (function) definition offered to the model. */
export interface ToolDef {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

/** A tool call the model asked for, as carried on an assistant message. */
export interface ToolCallRequest {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Google's signature for the call, returned with it. */
  extra_content?: unknown;
}

/** A normalized tool call surfaced from the stream. */
export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON argument string (may be empty until fully streamed). */
  arguments: string;
  /** Provider data that must come back with the call. */
  extra_content?: unknown;
}

/** Token accounting normalized across providers. */
export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /**
   * The subset of `completionTokens` that a generated image is made of (§P13).
   *
   * A subset, not an addition — providers count image tokens inside the
   * completion total — so a consumer must subtract before pricing the rest, or
   * it charges those tokens twice.
   */
  imageTokens?: number;
}

/**
 * The typed event stream every inference call produces (§3.1). Content and
 * reasoning arrive as separate token streams; tool calls and usage are
 * normalized across providers. Fetch/routing failures throw `RouterError`
 * instead of emitting an event — the API layer converts those to `error`
 * frames on the wire.
 */
export type RouterEvent =
  | { type: "token"; text: string }
  | { type: "reasoning"; text: string }
  /** An image the model produced, as a data: or https: URL. */
  | { type: "image"; image: GeneratedImage }
  /**
   * A tool call has been announced: its id and name are known, its arguments
   * are still streaming. Additive — the complete call still arrives as one
   * `tool_call` before `done`, so a consumer that ignores these loses nothing.
   */
  | { type: "tool_call_start"; id: string; index: number; name: string }
  /** A fragment of a started call's argument JSON. */
  | { type: "tool_call_delta"; id: string; argsDelta: string }
  | { type: "tool_call"; call: ToolCall }
  /** The turn's reasoning as signed blocks, once, before `done`. To be sent back unchanged. */
  | { type: "reasoning_details"; details: unknown[] }
  | { type: "usage"; usage: Usage }
  | { type: "done"; finishReason?: string }
  /** The provider that actually served the request — may differ from the
   *  caller's pre-flight resolveRoute() when a free model fell through to a
   *  backup provider after a 429/5xx from the first-choice one. */
  | { type: "provider"; provider: ProviderId; model?: string }
  /**
   * The model being waited for has gone quiet or failed, so this one has been
   * asked as well. Before the first token, and only for `freeSwap` requests.
   */
  | { type: "asking"; model: string; because: "slow" | "failed" | "again" }
  /**
   * Tools were delivered to this route through the prompt rather than the
   * provider's native `tools` field, and calls are being read back out of the
   * text. Emitted before the first token, like `capability`.
   */
  | { type: "tool_protocol"; protocol: "text" }
  /**
   * The request was retried with something removed because the route rejected
   * it. Emitted before the first token so the caller can both tell the user and
   * remember the fact — sending `tools` to a route that has already refused them
   * costs a round trip on every subsequent turn.
   */
  | { type: "capability"; capability: "tools"; supported: false };

/**
 * User-supplied keys, forwarded from the browser for a single request.
 * SECURITY: never persist these, never log them, never echo them in responses.
 *
 * Defined in `./user-keys` because the browser has to build the headers this
 * type describes, and that module is importable from both sides. Re-exported
 * here so the ~20 existing `from "@/lib/router"` imports keep working.
 */
export type { UserKeys } from "./user-keys";

export interface ProviderRuntime {
  id: ProviderId;
  baseUrl: string;
  apiKey?: string;
  headers: Record<string, string>;
  /** Wire shape this upstream speaks. See `./protocol`. */
  protocol: WireProtocol;
  /**
   * Whose allowance this attempt spends.
   *
   * The quota ledger meters `"operator"` only: when the user brought their own
   * key the quota is theirs, and the operator's counters have no authority over
   * it. `runtimeFor` decides which key is preferred; this records the outcome so
   * nothing downstream has to re-derive it from `userKeys` and get it wrong.
   */
  credential: "operator" | "user";
}

export interface ResolvedRoute {
  model: CatalogModel;
  route: ModelRoute;
  runtime: ProviderRuntime;
}

/** One attempted upstream call, recorded so the final error can explain itself. */
export interface RouteAttempt {
  provider: ProviderId;
  /** The provider-side model id we asked for. */
  routeModel: string;
  status?: number;
  error?: "timeout" | "network" | "stalled";
  /** First ~200 chars of the upstream body, credentials scrubbed. */
  detail?: string;
  ms: number;
}

export class RouterError extends Error {
  code:
    | "no_provider_configured"
    | "model_not_found"
    | "no_route"
    | "key_required"
    | "upstream_error"
    /** Every route answered 402 — the key has no credit. */
    | "no_credit"
    /** Every route answered 404 — the provider no longer serves it. */
    | "route_dead"
    /** Every route answered 401/403 — the key that carried them is bad. */
    | "provider_key_invalid"
    /** Every route answered 429 — free tiers cap requests per minute. */
    | "rate_limited"
    /**
     * Every free route's allowance is already spent for this window, so none
     * was attempted. Distinct from `rate_limited`, which is the provider
     * refusing after the fact — this one never left the building.
     */
    | "quota_exhausted"
    /** Every route hung. */
    | "all_routes_timed_out"
    /** Mixed failures across every route. */
    | "all_routes_failed"
    /** Every free model that could do it was asked. They were busy, or stayed silent. */
    | "nobody_answered";
  status: number;
  /** Populated when the failure happened after routing, one entry per try. */
  attempts?: RouteAttempt[];
  /**
   * How long until the request could succeed, when that is knowable. Lets the
   * client say *when* rather than only *no*.
   */
  retryAfterMs?: number;
  constructor(
    code: RouterError["code"],
    message: string,
    status = 400,
    attempts?: RouteAttempt[],
  ) {
    super(message);
    this.code = code;
    this.status = status;
    if (attempts?.length) this.attempts = attempts;
  }
}

/**
 * Strip anything that looks like a credential out of an upstream error body.
 * Provider errors sometimes echo the request; a key must never reach a client
 * or a log.
 */
function scrubSecrets(text: string): string {
  // One pattern per credential shape that can reach an upstream. Any provider's
  // key can now arrive as a user credential, so this list tracks `PROVIDERS`:
  // adding a provider without adding its key shape here means a rejected key can
  // be echoed back inside a provider's own error body.
  return text
    .replace(/nvapi-[A-Za-z0-9_-]{8,}/g, "nvapi-***")
    .replace(/sk-or-v1-[A-Za-z0-9]{8,}/g, "sk-or-v1-***")
    .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, "sk-ant-***")
    // Covers OpenAI, DeepSeek and DashScope, which all use a bare `sk-` prefix.
    // Hyphens and underscores are in the class so a segmented key (`sk-ant-…`,
    // `sk-or-v1-…`) is matched whole rather than truncated at the first dash.
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-***")
    .replace(/gsk_[A-Za-z0-9]{16,}/g, "gsk_***")
    .replace(/xai-[A-Za-z0-9]{16,}/g, "xai-***")
    .replace(/csk-[A-Za-z0-9_-]{16,}/g, "csk-***")
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer ***");
}

/**
 * Build a runtime for a provider, or null if it isn't configured.
 * A per-request user key (BYOK) takes precedence over the operator env key for
 * any provider — which is what lets someone bring their own free-tier Groq or
 * Z.ai key and not depend on what the operator chose to fund.
 */
export function getProviderRuntime(
  id: ProviderId,
  userKeys?: UserKeys,
): ProviderRuntime | null {
  const meta = PROVIDERS[id];
  const baseUrl =
    process.env[`${id.toUpperCase()}_BASE_URL`] || meta.defaultBaseUrl;
  let apiKey = meta.apiKeyEnv ? process.env[meta.apiKeyEnv] : undefined;

  // BYOK: the user's own key for this provider (when present) replaces the
  // operator's. `runtimeFor` decides *whether* to prefer it; this just makes it
  // available for every provider rather than OpenRouter alone.
  const userKey = userKeys?.[id];
  if (userKey) apiKey = userKey;

  // Local is only considered available when a base URL is explicitly provided.
  if (id === "local") {
    if (!process.env.LOCAL_BASE_URL) return null;
  } else if (!apiKey) {
    return null;
  }

  const protocol: WireProtocol = meta.protocol ?? "openai";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    // Anthropic authenticates with `x-api-key` and requires a dated
    // `anthropic-version`; everyone else takes a bearer token.
    ...protocolHeaders(protocol, apiKey),
  };
  if (id === "openrouter") {
    headers["HTTP-Referer"] =
      process.env.OPENROUTER_SITE_URL || "https://llmatlas.xyz";
    headers["X-Title"] = process.env.OPENROUTER_SITE_NAME || "LLM Atlas";
  }
  return {
    id,
    baseUrl,
    apiKey,
    headers,
    protocol,
    credential: userKey ? "user" : "operator",
  };
}

export function configuredProviderIds(): ProviderId[] {
  return PROVIDER_LIST.filter((p) => getProviderRuntime(p.id) !== null).map(
    (p) => p.id,
  );
}

export function isAnyProviderConfigured(): boolean {
  return configuredProviderIds().length > 0;
}

/** The routing inputs that live outside the catalog. */
export function routeEnv(userKeys?: UserKeys): RouteEnv {
  return {
    configured: configuredProviderIds(),
    userKeys: userKeyProviders(userKeys),
    servePaid: process.env.OPERATOR_SERVE_PAID === "true",
    freeCeilingPerM: Number(process.env.ATLAS_FREE_OPEN_CEILING_PER_M ?? 0) || 0,
  };
}

/**
 * A runtime for one route.
 *
 * For a free route the operator's key is preferred, so a user's own OpenRouter
 * key isn't spent (and rate-limited) on `:free` variants the operator can serve.
 * For a metered route the user's key comes first — the operator must never
 * silently pay unless `OPERATOR_SERVE_PAID` says so.
 */
function runtimeFor(
  route: ModelRoute,
  cost: "free" | "metered",
  userKeys?: UserKeys,
): ProviderRuntime | null {
  if (cost === "free") {
    return getProviderRuntime(route.provider) ?? getProviderRuntime(route.provider, userKeys);
  }
  return getProviderRuntime(route.provider, userKeys) ?? getProviderRuntime(route.provider);
}

/**
 * Every route worth attempting for this model, in failover order.
 *
 * Ordering and cost come from `modelAvailability` — the same function the pickers
 * use — so what the UI labels and what the server dials can't diverge. Notably
 * a `free` verdict yields *only* zero-cost routes, which is what makes the
 * "advance on every failure" policy in `streamChatEvents` safe.
 */
/** The routes of several models, one model after the other. One that cannot be dialled right now is left out. */
function routesOf(models: readonly CatalogModel[], userKeys?: UserKeys): ResolvedRoute[] {
  return models.flatMap((m) => {
    try {
      return resolveCandidates(m.id, userKeys);
    } catch {
      return [];
    }
  });
}

export function resolveCandidates(
  modelId: string,
  userKeys?: UserKeys,
): ResolvedRoute[] {
  // The routed alias expands to the tier's real models, best first, so the
  // failover loop moves across *models* the way it already moves across a
  // model's routes — and each candidate still carries the model it belongs to,
  // which is how the caller learns who actually answered.
  if (modelId === AUTO_FREE_MODEL_ID) {
    const expanded = routesOf(agentGradeFreeModels(routeEnv(userKeys)), userKeys);
    if (expanded.length === 0) {
      throw new RouterError(
        "no_provider_configured",
        "No free agent-capable model is available on the connected providers.",
        503,
      );
    }
    return expanded;
  }

  const model = getModelById(modelId);
  if (!model) throw new RouterError("model_not_found", `Unknown model: ${modelId}`, 404);
  if (model.routes.length === 0)
    throw new RouterError("no_route", `${model.name} has no routable provider`, 422);

  const env = routeEnv(userKeys);
  const availability = modelAvailability(model, env);

  if (availability.kind === "needs_key") {
    throw new RouterError(
      "key_required",
      `${model.name} is a paid model — add your OpenRouter key to use it.`,
      402,
    );
  }

  if (availability.kind === "unavailable") {
    if (availability.reason === "no_free_route") {
      throw new RouterError(
        "no_provider_configured",
        `${model.name} has no free route on the connected providers.`,
        503,
      );
    }
    throw new RouterError(
      "no_provider_configured",
      `No connected provider can serve ${model.name}. The operator must add a key (NVIDIA_API_KEY, GOOGLE_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or LOCAL_BASE_URL).`,
      503,
    );
  }

  const cost = availability.kind === "free" ? "free" : "metered";
  const resolved: ResolvedRoute[] = [];
  for (const route of availability.candidates) {
    const runtime = runtimeFor(route, cost, userKeys);
    if (runtime) resolved.push({ model, route, runtime });
  }

  if (resolved.length === 0) {
    // `modelAvailability` said a provider was configured but no runtime built —
    // only reachable if the env changed between the two reads.
    throw new RouterError(
      "no_provider_configured",
      `No connected provider can serve ${model.name}.`,
      503,
    );
  }
  return resolved;
}

/**
 * The single route that would serve a model right now. Thin wrapper over
 * {@link resolveCandidates} kept for the API routes that only need the provider
 * name for a pre-flight check.
 *
 * Deliberately does NOT consult the quota ledger: it is a synchronous naming
 * helper, and a route it names may still be skipped by
 * {@link resolveServableCandidates} when the turn is actually spent.
 */
export function resolveRoute(modelId: string, userKeys?: UserKeys): ResolvedRoute {
  return resolveCandidates(modelId, userKeys)[0];
}

/** "45 seconds", "12 minutes", "3 hours": enough to answer "when". */
function humanizeMs(ms: number): string {
  const say = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const s = Math.ceil(ms / 1000);
  if (s < 60) return say(s, "second");
  const m = Math.ceil(s / 60);
  if (m < 60) return say(m, "minute");
  return say(Math.ceil(m / 60), "hour");
}

/** Nothing is broken: the free requests are used up, and this is when there are new ones. */
function freeUsedUp(waitMs: number, attempts: RouteAttempt[] = []): RouterError {
  const err = new RouterError(
    "quota_exhausted",
    `The free answers are used up for now. The allowance resets in about ${humanizeMs(waitMs)}. To go on right away, add your own key in Settings.`,
    429,
    attempts,
  );
  err.retryAfterMs = waitMs;
  return err;
}

const isOperators = (c: ResolvedRoute): boolean => c.runtime.credential === "operator";

/** The same route on the person's own key, if they have one for it. */
function onOwnKey(c: ResolvedRoute, userKeys?: UserKeys): ResolvedRoute | null {
  const runtime = getProviderRuntime(c.route.provider, userKeys);
  return runtime?.credential === "user" ? { ...c, runtime } : null;
}

/** Those a small request on the side may use: none of a daily allowance that is half gone. */
async function toSpare(candidates: ResolvedRoute[], userKeys?: UserKeys): Promise<ResolvedRoute[]> {
  const low = await lanesRunningLow(candidates.filter(isOperators).map((c) => c.route.provider).filter(isScarce));
  if (!low.size) return candidates;
  const keep = candidates.flatMap((c) => (isOperators(c) && low.has(c.route.provider) ? (onOwnKey(c, userKeys) ?? []) : c));
  if (!keep.length) throw freeUsedUp(msUntilReset("day", Date.now()));
  return keep;
}

/** A provider with few free requests a day is kept for when the others cannot answer. */
function scarceLast(candidates: ResolvedRoute[]): ResolvedRoute[] {
  const scarce = (c: ResolvedRoute) => isOperators(c) && isScarce(c.route.provider);
  return [...candidates.filter((c) => !scarce(c)), ...candidates.filter(scarce)];
}

/**
 * Candidates that are both routable and still have allowance left.
 *
 * `resolveCandidates` is synchronous and pure; reading the ledger is neither,
 * which is why this is a separate async step rather than a condition inside it.
 *
 * An exhausted lane is **skipped, never attempted**. That is the entire reason
 * to keep a ledger instead of reacting to 429s: reacting costs a round trip,
 * and on a provider that counts rejected requests it digs the hole deeper.
 *
 * Only operator-funded lanes can be blocked — a route carrying the user's own
 * key spends their allowance, which Atlas neither owns nor can observe.
 */
export async function dropExhaustedCandidates(
  candidates: ResolvedRoute[],
  userKeys?: UserKeys,
  now: number = Date.now(),
): Promise<ResolvedRoute[]> {
  const { blocked, retryAfterMs: waitMs } = await dropExhausted(
    candidates.map((cand) => ({
      cand,
      provider: cand.route.provider,
      operatorFunded: cand.runtime.credential === "operator",
    })),
    now,
  );

  const spent = new Set(blocked);
  const keep: ResolvedRoute[] = [];
  for (const cand of candidates) {
    if (!(cand.runtime.credential === "operator" && spent.has(cand.route.provider))) {
      keep.push(cand);
      continue;
    }
    // The operator's allowance on this lane is gone — but the user may hold
    // their own key for it, and that quota is untouched.
    //
    // `runtimeFor` deliberately prefers the operator's key on a free route, so
    // a BYOK user's key normally sits unused. That is right while the operator
    // can still pay and wrong the moment they cannot: without this the app
    // would tell someone to connect a key they had already connected. Rebuilt
    // in place so failover order is preserved.
    const own = onOwnKey(cand, userKeys);
    if (own) keep.push(own);
  }
  if (keep.length > 0) return keep;
  throw freeUsedUp(waitMs);
}

/** Resolve and filter in one step, for callers that need no other view. */
export async function resolveServableCandidates(
  modelId: string,
  userKeys?: UserKeys,
  now: number = Date.now(),
): Promise<ResolvedRoute[]> {
  return dropExhaustedCandidates(resolveCandidates(modelId, userKeys), userKeys, now);
}

/** Free models asked besides the chosen one. Each costs a request from a daily allowance. */
const MAX_STAND_INS = 5;

/** Characters of text in a request. Images are left out: they are not sized in characters. */
function textLength(messages: readonly ChatMessage[]): number {
  let n = 0;
  for (const m of messages) {
    if (typeof m.content === "string") n += m.content.length;
    else for (const p of m.content ?? []) if (p.type === "text") n += p.text.length;
    for (const c of m.tool_calls ?? []) n += c.function.arguments.length;
    n += m.reasoning_content?.length ?? 0;
  }
  return n;
}

const holdsPictures = (messages: readonly ChatMessage[]): boolean =>
  messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));

/** Few models see, and a host often stops taking pictures for a while, so all of them are asked. */
const MOST_THAT_SEE = 12;

/** Whether a model can take this request: it fits the conversation, and sees when there are pictures. */
function suitsRequest(params: Pick<StreamParams, "messages" | "maxTokens">): (m: CatalogModel) => boolean {
  const sees = holdsPictures(params.messages);
  const needs = textLength(params.messages) / 3.5 + Math.min(params.maxTokens ?? 1_000, 4_000);
  return (m) => m.contextWindow >= needs && (!sees || m.modalities.includes("vision"));
}

/** What the person said last. */
function lastAsked(messages: ChatMessage[]): string {
  const c = messages.findLast((m) => m.role === "user")?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => ("text" in p && typeof p.text === "string" ? p.text : "")).join(" ") : "";
}

/** The free models to ask, best first for the language of the question. */
function freeModels(env: RouteEnv, messages: ChatMessage[], limit: number, can: (m: CatalogModel) => boolean): CatalogModel[] {
  return wantsIndian(lastAsked(messages)) ? goodAtIndianFirst(agentGradeFreeModels(env, 24, can)).slice(0, limit) : agentGradeFreeModels(env, limit, can);
}

/**
 * The free models that could answer this request in the chosen one's place.
 *
 * Empty unless the chosen model is itself free here, so a swap can never change
 * who pays. Only models that can do the job: big enough for the conversation,
 * and able to see when it holds pictures.
 */
function standIns(modelId: string, params: Pick<StreamParams, "messages" | "userKeys" | "maxTokens" | "except">): ResolvedRoute[] {
  const model = getModelById(modelId);
  const env = routeEnv(params.userKeys);
  if (!model || modelAvailability(model, env).kind !== "free") return [];
  const suits = suitsRequest(params);
  const others = freeModels(env, params.messages, holdsPictures(params.messages) ? MOST_THAT_SEE : MAX_STAND_INS, (m) => m.id !== model.id && m.id !== params.except && suits(m));
  return routesOf(others, params.userKeys);
}

/**
 * Everyone to ask for this request, in order, with spent allowances left out.
 *
 * Also what the API checks before it starts streaming, so "nothing can answer
 * this" is still an HTTP error rather than a broken stream.
 */
export async function candidatesFor(
  params: Pick<StreamParams, "modelId" | "messages" | "userKeys" | "maxTokens" | "freeSwap" | "except" | "aside">,
): Promise<ResolvedRoute[]> {
  const auto = params.modelId === AUTO_FREE_MODEL_ID;
  const pictures = holdsPictures(params.messages);
  const suits = suitsRequest(params);
  const able = auto ? routesOf(freeModels(routeEnv(params.userKeys), params.messages, pictures ? MOST_THAT_SEE : TIER_SIZE, (m) => suits(m) && m.id !== params.except), params.userKeys) : [];
  const own = able.length ? able : resolveCandidates(params.modelId, params.userKeys);
  const others = params.freeSwap && !auto ? standIns(params.modelId, params) : [];
  const left = await dropExhaustedCandidates(auto ? scarceLast(own) : [...own, ...scarceLast(others)], params.userKeys);
  const servable = params.aside ? await toSpare(left, params.userKeys) : left;
  const asked = (r: ModelRoute): AskedRoute => (pictures ? { ...r, pictures } : r);
  // The alias has no chosen model, so a slow member simply goes to the back.
  return byPace(servable.map((c) => ({ ...c, route: asked(c.route), chosen: !auto && c.model.id === own[0].model.id })));
}

export interface StreamParams {
  modelId: string;
  messages: ChatMessage[];
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  /** Stop sequences. */
  stop?: string[];
  seed?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  /** Thinking budget for reasoning models that support it. */
  reasoningEffort?: "low" | "medium" | "high";
  /**
   * The most a free model may think before it answers, in tokens; see
   * `lib/agent-core/thinking.ts`. Ignored for a model that somebody pays for.
   */
  thinkingTokens?: number;
  /** text / JSON object / JSON schema output constraint. */
  responseFormat?:
    | { type: "text" }
    | { type: "json_object" }
    | { type: "json_schema"; json_schema: Record<string, unknown> };
  /** Tools the model may call. */
  tools?: ToolDef[];
  toolChoice?:
    | "auto"
    | "none"
    | "required"
    | { type: "function"; function: { name: string } };
  /**
   * How tools reach the model.
   *
   *  - `"native"` (default): the provider's own `tools` field. A route that
   *    rejects it is retried with no tools at all and a `capability` event.
   *  - `"auto"`: native first; a route that rejects `tools` is retried in the
   *    text protocol instead of losing them.
   *  - `"text"`: text protocol from the start, for a model already known not
   *    to call tools natively.
   *
   * See `lib/agent-core/protocol/text-tools.ts`.
   */
  toolProtocol?: "native" | "auto" | "text";
  /**
   * When this model is free and stays silent, ask the next free models too and
   * take the first answer. The `provider` event names the one that answered.
   *
   * Off by default, because some callers are asking about *this* model: a
   * comparison or a benchmark must not be answered by another one. Never moves
   * to a model anybody pays for, and never applies to one that is paid for.
   */
  freeSwap?: boolean;
  /**
   * The model that must not answer in place of another: a second opinion on an
   * answer is none when it comes from whoever gave it.
   */
  except?: string;
  /**
   * A small thing beside the answer, such as a name for the chat. It never
   * takes a daily allowance that is running low, and asks once.
   */
  aside?: boolean;
  signal?: AbortSignal;
  userKeys?: UserKeys;
}

/**
 * Params a provider's OpenAI-compat layer rejects with a 400 (verified live);
 * they are dropped from the request body for that provider.
 */
const UNSUPPORTED_PARAMS: Partial<Record<ProviderId, readonly string[]>> = {
  groq: ["top_k"],
  google: ["top_k", "seed", "frequency_penalty", "presence_penalty"],
};

/**
 * How each provider is told to think no longer than this; the others cannot be.
 * Measured: both keep to it within a few words, and a model that does not know
 * the field names it in its refusal, so `adaptRequest` sends it on without.
 */
const THINK_AT_MOST: Partial<Record<ProviderId, (tokens: number) => Record<string, unknown>>> = {
  nvidia: (tokens) => ({ reasoning_budget: tokens }),
  // It takes a length or an effort, not both.
  openrouter: (tokens) => ({ reasoning: { max_tokens: tokens }, reasoning_effort: undefined }),
};

/**
 * `rejectsTools` — whether a 400/422 is the provider objecting to `tools` — is
 * the counterpart of `adaptRequest` in `./adapt`, with the same remedy: re-queue
 * the route with the offending field removed rather than burning it. It lives in `lib/chat/tool-support.ts` because the client needs the same verdict
 * to decide whether to keep offering tools, and one matcher cannot drift from
 * itself. That module is where it is tested against real provider bodies.
 */

/** The same, to answer without thinking first. */
const NO_THINKING: Partial<Record<ProviderId, Record<string, unknown>>> = {
  nvidia: { chat_template_kwargs: { enable_thinking: false } },
  openrouter: { reasoning: { enabled: false } },
};

/** For a model that will not go without. */
const LEAST_THINKING = 500;

/** Build the OpenAI-compatible request body, omitting undefined params. */
function buildBody(
  route: ModelRoute,
  p: StreamParams,
  quirks: RouteQuirks,
  omitTools = false,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: route.model,
    messages: replayReasoning(p.messages, route.provider, quirks.reasoning),
    temperature: p.temperature ?? 0.7,
    stream: true,
    // Only carries token accounting. NVIDIA NIM takes it for some models and
    // answers 422 for others, which is what `quirks` is for.
    stream_options: { include_usage: true },
  };
  if (p.topP !== undefined) body.top_p = p.topP;
  if (p.topK !== undefined) body.top_k = p.topK;
  const maxTokens = quirks.maxTokens ?? p.maxTokens;
  if (maxTokens) body[quirks.completionTokens ? "max_completion_tokens" : "max_tokens"] = maxTokens;
  if (p.stop && p.stop.length) body.stop = p.stop;
  if (p.seed !== undefined) body.seed = p.seed;
  if (p.frequencyPenalty !== undefined) body.frequency_penalty = p.frequencyPenalty;
  if (p.presencePenalty !== undefined) body.presence_penalty = p.presencePenalty;
  if (p.reasoningEffort) body.reasoning_effort = p.reasoningEffort;
  if (p.thinkingTokens === 0 && !quirks.mustThink) Object.assign(body, NO_THINKING[route.provider]);
  else if (p.thinkingTokens !== undefined) Object.assign(body, THINK_AT_MOST[route.provider]?.(p.thinkingTokens || LEAST_THINKING));
  if (p.responseFormat) body.response_format = p.responseFormat;
  if (!omitTools && p.tools && p.tools.length) {
    body.tools = p.tools;
    if (p.toolChoice) body.tool_choice = p.toolChoice;
  }
  for (const key of UNSUPPORTED_PARAMS[route.provider] ?? []) delete body[key];
  for (const key of quirks.omit) delete body[key];
  return body;
}

/**
 * How long we wait for response *headers*. A provider that has not answered by
 * now is treated as down and the next route is tried.
 */
export const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Headers → first byte of the stream. `fetch` resolves on headers, so a provider
 * can accept the request and then hang forever; NVIDIA NIM does exactly that for
 * several advertised models (`meta/llama-3.3-70b-instruct` hung for 55 s under a
 * direct curl). This is the window that catches it, and it is the last point at
 * which failing over is still possible.
 */
export const FIRST_CHUNK_TIMEOUT_MS = 20_000;

/**
 * Gap between chunks once tokens are flowing. Generous, because a long
 * generation legitimately pauses. Past the first chunk we cannot fail over —
 * output has already been shown — so this ends the stream instead.
 */
export const IDLE_TIMEOUT_MS = 60_000;

/**
 * Ceiling on the idle gap, however slow the model claims to be.
 *
 * Past this a silent connection is more likely dead than thinking, and holding
 * it open costs the user the turn either way.
 */
export const MAX_IDLE_TIMEOUT_MS = 300_000;

/** Throughput at which the 60-second constant above was a comfortable gap. */
const BASELINE_TPS = 100;

/**
 * The idle gap for a specific model.
 *
 * `IDLE_TIMEOUT_MS` answers "has this connection died", and 60 s answers it well
 * for a model that emits tokens continuously. It answers it wrongly for a large
 * reasoning model: measured live, mid-build, Nemotron 3 Ultra streamed a hundred
 * reasoning deltas, went quiet while it composed the next step, and was cut off
 * at sixty seconds — reported as `finish_reason: "stalled"`.
 *
 * That is the worst of the failure modes found here, because `stalled` is the
 * one finish reason nothing retries: {@link shouldContinue} declines it by
 * design, on the correct reasoning that a hung connection is the failover
 * layer's problem — and the failover layer cannot act, because the route was
 * committed long ago. So the build ended with an empty assistant message and no
 * error, having spent two rounds and produced nothing.
 *
 * Scaled inversely with throughput and floored at today's value, so a fast model
 * keeps exactly the gap it has now. `GENERATION_SLOWDOWN`'s margin is folded in
 * for the same reason it exists in `build-budget.ts`: the catalog's throughput
 * is a vendor best case, measured at roughly half on the one model this was
 * tested against.
 */
export function idleTimeoutFor(model?: { throughputTps?: number } | null): number {
  const tps = model?.throughputTps;
  if (!tps || tps <= 0) return IDLE_TIMEOUT_MS;
  const scaled = IDLE_TIMEOUT_MS * (BASELINE_TPS / tps) * 2;
  return Math.min(MAX_IDLE_TIMEOUT_MS, Math.max(IDLE_TIMEOUT_MS, Math.round(scaled)));
}

/**
 * How long a **parked** route gets once every other candidate has failed.
 *
 * The two deadlines above are failover deadlines: they answer "should I try
 * somewhere else yet", and ten seconds is the right answer to that. They were
 * being used to answer a second question they cannot answer — "is this provider
 * ever going to reply" — and on a large model the answer to the two questions
 * differs by a minute.
 *
 * Measured, repeatedly, on `nvidia/nemotron-3-ultra-550b-a55b`: **56–60 s to
 * first byte** for a five-token prompt, against 2.6 s for the 120B in the same
 * family and 0.3 s for the 30B. NVIDIA NIM withholds response headers until
 * generation starts, so a 550B model's queue and prefill land inside the connect
 * window. Every route timed out, and a model with a million-token window — the
 * one model in the catalog that exists to do long-context work — could not be
 * called at all.
 *
 * The fix is not a bigger number: raising `CONNECT_TIMEOUT_MS` would make a
 * genuinely dead provider hold the user for a minute before failing over. It is
 * to stop treating "slow" as "dead". A route that misses the eager deadline is
 * **parked, not aborted** — the request stays in flight, the queue moves on to
 * the next candidate immediately, and only if nothing else answers do we come
 * back and wait. Failover stays as fast as it was; the slow route is simply no
 * longer thrown away while it was still working.
 *
 * Parking rather than re-issuing also matters for cost, which is the whole point
 * on a long-context model: aborting and retrying would pay prefill twice on a
 * prompt that can be hundreds of thousands of tokens.
 *
 * Three minutes, because the caller's own `AbortSignal` is still live — Stop
 * works throughout — so this is a backstop against a provider that never
 * answers, not the mechanism the user waits on.
 */
export const PATIENT_DEADLINE_MS = 180_000;

/**
 * Silence, from the moment of asking, after which another *free* route is asked
 * as well. Shorter than the two deadlines above together: asking twice costs
 * nobody anything, so there is no reason to wait for headers and then again for
 * a first word.
 */
export const FREE_PATIENCE_MS = 6_000;

/** The same, when it was asked not to think: a healthy one speaks within a second. */
export const FREE_PATIENCE_QUICK_MS = 2_500;

/** The same, for a route that kept somebody waiting in the last few minutes. */
export const FREE_PATIENCE_AFTER_TROUBLE_MS = 3_000;

/**
 * When several free models were asked and none has said a word, this ends it:
 * a minute and a half in all, and long enough for the last one asked. Somebody
 * is sitting in front of it. A model that is alone gets its patient deadline.
 */
export const ALL_SILENT_MS = 90_000;
const LAST_ASKED_MS = 45_000;

/**
 * The free models write the languages of India less surely than English, and
 * now and then a word of a third language slips in. Kept calm it is rare: of
 * 1,270 words in six of these languages 34 were foreign at 0.7, and 5 of 1,012
 * at 0.05, measured on 2026-12-29.
 */
const CALM = 0.05;

/** Requests spent on asking busy models again. */
const MOST_AGAIN = 6;

/**
 * Requests one question may take from a provider that gives few a day. A
 * refusal counts there like an answer: without an end, four questions at a
 * busy hour used up a day's fifty.
 */
export const MOST_SCARCE = 4;

/** Rings after `ms`, or as soon as the caller goes away. */
function alarm(ms: number, signal?: AbortSignal): { rings: Promise<void>; stop: () => void } {
  let ring = () => {};
  const rings = new Promise<void>((resolve) => {
    ring = resolve;
  });
  const timer = setTimeout(ring, Math.max(0, ms));
  signal?.addEventListener("abort", ring, { once: true });
  return {
    rings,
    stop: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", ring);
    },
  };
}

/** Something about the request itself was refused, so it is not a matter of who is busy. */
const aboutTheRequest = (status?: number) => status === 400 || status === 413 || status === 422;

/**
 * A frame that carries something: words, thinking, a tool call or a picture.
 * A frame naming only the role, or with empty content, does not.
 */
const SAYS_SOMETHING =
  /"(?:content|reasoning|reasoning_content|text|thinking|partial_json)"\s*:\s*"[^"]|"(?:tool_calls|images|reasoning_details)"\s*:\s*\[\s*\{|"type"\s*:\s*"tool_use"/;

const FIRST_ERROR = /^data:\s*(\{.*"error"\s*:\s*[{"].*\})\s*$/m;

/** An error frame sent before any answer, in the words the provider used. */
function errorIn(text: string): { message: string; status?: number } | null {
  const line = text.match(FIRST_ERROR)?.[1];
  if (!line) return null;
  try {
    const json = JSON.parse(line);
    const err = json.error;
    if (!err) return null;
    const status = Number(typeof err === "object" ? (err.code ?? err.status) : undefined);
    return {
      message: typeof err === "string" ? err : (err.message ?? "The provider reported an error."),
      ...(status >= 400 ? { status } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Read until the stream says something.
 *
 * A route that has sent *bytes* has not necessarily answered. OpenRouter opens
 * every stream with `: OPENROUTER PROCESSING` comment lines while the upstream
 * provider is still queueing, and several hosts send a frame with only the role
 * long before the first word. Treating either as "this route works" is how a
 * keepalive beats a route that was about to send real tokens: the committed
 * stream then delivers nothing, the better route has already been abandoned,
 * and the turn ends with an empty assistant message. Seen live, mid-build.
 *
 * Every chunk consumed here is handed back so the parser sees the stream whole.
 */
async function readUntilAnswer(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<{ chunks: Uint8Array[] } | { empty: true } | { refused: { message: string; status?: number } }> {
  const chunks: Uint8Array[] = [];
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const r = await reader.read();
    if (r.done) return { empty: true };
    if (!r.value) continue;
    chunks.push(r.value);
    text += decoder.decode(r.value, { stream: true });
    if (SAYS_SOMETHING.test(text)) return { chunks };
    const refused = errorIn(text);
    if (refused) return { refused };
    if (/"stop_reason"\s*:\s*"refusal"/.test(text)) return { refused: { message: DECLINED } };
  }
}

class ReadTimeout extends Error {}

/** One `reader.read()`, bounded. Throws `ReadTimeout` rather than hanging. */
async function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  ms: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ReadTimeout()), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Turn the recorded attempts into one error a user can act on.
 *
 * `userKeys` is needed only to say *whose* credential was rejected. Now that any
 * provider can be dialled with the user's own key, blaming "the operator key"
 * unconditionally sends someone to check an env var they do not control.
 */
function aggregateFailure(
  model: CatalogModel,
  attempts: RouteAttempt[],
  userKeys?: UserKeys,
): RouterError {
  const list = attempts
    .map((a) => {
      const what = a.error ? `${a.error} after ${Math.round(a.ms)}ms` : `HTTP ${a.status}`;
      // `detail` is the first ~200 chars of the upstream body, already
      // credential-scrubbed where it is recorded. It was being collected and
      // then dropped here, which is how "fetch failed" — the one string that
      // says the address was unreachable — never reached anyone.
      return `${a.provider}/${a.routeModel} ${what}${a.detail ? ` (${a.detail})` : ""}`;
    })
    .join("; ");

  /**
   * Only routes that actually got an HTTP response can testify about a status.
   *
   * These predicates used to run over *every* attempt, which let one
   * unreachable route veto the diagnosis for all the others: a dead
   * `LOCAL_BASE_URL` records `status: undefined`, so `every(a => a.status ===
   * 401)` went false and a genuinely rejected NVIDIA key was reported as the
   * generic `all_routes_failed` instead of "the operator key was rejected".
   * Since `.env.example` shipped `LOCAL_BASE_URL` live, that was the default
   * state of a fresh clone, and it silently disabled every actionable message
   * below.
   *
   * A route that never connected is evidence about reachability, not about
   * whether a key is valid — so it belongs to `all_routes_failed` (which still
   * reads `attempts` in full, via `list`) and to nothing else.
   */
  const answered = attempts.filter((a) => a.status !== undefined);
  /** Status-based verdicts: only routes that got a response may testify. */
  const every = (p: (a: RouteAttempt) => boolean) => answered.length > 0 && answered.every(p);
  /**
   * Transport-based verdicts: judged over *every* attempt, since a route that
   * never answered is exactly the evidence these are about. Keeping this
   * separate is load-bearing — a timeout also carries no `status`, so routing it
   * through `answered` would leave that list empty and downgrade a genuine
   * all-hung request to `all_routes_failed`.
   */
  const everyAttempt = (p: (a: RouteAttempt) => boolean) =>
    attempts.length > 0 && attempts.every(p);
  /** Providers named in a status-based message — never the ones that never answered. */
  const answeredProviders = () => [...new Set(answered.map((a) => a.provider))].join(" / ");

  if (every((a) => a.status === 402)) {
    return new RouterError(
      "no_credit",
      `${model.name} needs a funded key. A zero-credit OpenRouter key can only run ":free" model variants — pick a model from the Free tab, or top up your OpenRouter account.`,
      402,
      attempts,
    );
  }
  if (every((a) => a.status === 404 || a.status === 422)) {
    return new RouterError(
      "route_dead",
      `${model.name} is no longer served by ${answeredProviders()}. The next catalog sync will drop it — please pick another model.`,
      502,
      attempts,
    );
  }
  if (every((a) => a.status === 429)) {
    return new RouterError(
      "rate_limited",
      `${model.name} is rate-limited right now. Free provider tiers cap requests per minute — wait a moment and retry, or pick another model from the Free tab.`,
      429,
      attempts,
    );
  }
  if (every((a) => a.status === 401 || a.status === 403)) {
    // Whose key actually carried these attempts? If every provider that answered
    // was dialled with the user's own credential, the operator cannot help.
    const rejected = [...new Set(answered.map((a) => a.provider))];
    const allUserKeyed = rejected.length > 0 && rejected.every((id) => Boolean(userKeys?.[id]));
    return new RouterError(
      "provider_key_invalid",
      allUserKeyed
        ? `Your ${answeredProviders()} key was rejected. Check it in Settings, or reconnect it.`
        : `The operator key for ${answeredProviders()} was rejected. Check the provider API key.`,
      502,
      attempts,
    );
  }
  if (everyAttempt((a) => a.error === "timeout")) {
    return new RouterError(
      "all_routes_timed_out",
      `${model.name} did not respond on any route (${list}). The provider is likely overloaded — try another model.`,
      504,
      attempts,
    );
  }
  return new RouterError(
    "all_routes_failed",
    `Every route for ${model.name} failed: ${list}.`,
    502,
    attempts,
  );
}

/**
 * Stream a chat completion as a typed event stream (§3.1): `token`,
 * `reasoning`, `tool_call`, `usage`, `done`. Works across every provider
 * (OpenAI-compatible chat/completions). Routing / transport failures throw
 * `RouterError`; the API layer converts those to `error` frames on the wire.
 *
 * Who answers is a race with a head start, see `race`. A request with
 * `freeSwap` may be answered by another free model; the `provider` event says so.
 *
 * Failover policy: **advance on every failure except a caller abort.** The
 * previous rule — retry only on 429/5xx — meant a 404 from the first route
 * aborted the whole request, and because NVIDIA sorts first in `ROUTE_PRIORITY`,
 * 15 models with a perfectly good OpenRouter route were unreachable. A status
 * table is the wrong shape here: any status classified wrongly strands a working
 * route. Advancing always cannot over-bill, because a `free` verdict from
 * `modelAvailability` contains only zero-cost candidates.
 */
export async function* streamChatEvents(
  params: StreamParams,
): AsyncGenerator<RouterEvent, void, unknown> {
  // Taken BEFORE the ledger filter, deliberately. `preferred` exists to tell the
  // client when the serving provider differs from what its own pre-flight
  // `resolveRoute` predicted — and that prediction is unfiltered. Reading it off
  // the filtered list would make a ledger-skipped lane look like the intended
  // one and silently suppress the `provider` event.
  const chosen = resolveCandidates(params.modelId, params.userKeys)[0];
  const preferred = chosen.route.provider;
  const candidates = await candidatesFor(params);
  const model = params.modelId === AUTO_FREE_MODEL_ID ? candidates[0].model : chosen.model;
  const freeHere = modelAvailability(model, routeEnv(params.userKeys)).kind === "free";

  const attempts: RouteAttempt[] = [];

  interface Committed {
    reader: ReadableStreamDefaultReader<Uint8Array>;
    provider: ProviderId;
    /** Chunks consumed while waiting for the first words, replayed intact. */
    first: Uint8Array[];
    /** The committed attempt ran without the `tools` the caller supplied. */
    toolsDropped: boolean;
    /** Tools went through the prompt; calls are parsed out of the reply. */
    textTools: boolean;
    /** The catalog model this route belongs to — not always the one asked for. */
    modelId: string;
    /** This attempt spent the operator's allowance, so the ledger counts it. */
    operatorFunded: boolean;
    /** Upstream response headers, read for the provider's own quota figures. */
    responseHeaders: Headers;
  }
  interface QueueItem {
    cand: ResolvedRoute;
    /** What this route is known, or has just turned out, not to accept. */
    quirks: RouteQuirks;
    omitTools: boolean;
    /** Send tools through the prompt. Implies `omitTools`. */
    textTools?: boolean;
  }
  type Outcome =
    | { kind: "committed"; value: Committed }
    | { kind: "requeue"; item: QueueItem }
    /** `busy`: it refused for the moment. */
    | { kind: "failed"; busy?: Busy };
  /** One request in flight. */
  interface Asked {
    cand: ResolvedRoute;
    item: QueueItem;
    outcome: Promise<Outcome>;
    /** Resolves when its patience runs out. The request itself goes on. */
    quiet: Promise<void>;
    /** Still inside its patience, so nobody else is asked yet. */
    fresh: boolean;
    askedAt: number;
    /** Somebody else answered; stop this one so nobody pays for output nobody reads. */
    stop: () => void;
  }

  // Token spend for the quota ledger, accumulated across the stream. Requests
  // are counted at commit; tokens cannot be, because nothing knows them yet.
  let billedPrompt = 0;
  let billedCompletion = 0;

  // A work queue rather than a plain loop, so one candidate can be re-queued with
  // a reduced body (see `./adapt`) without duplicating the attempt
  // machinery or letting a compatibility quirk consume a whole route.
  const startInText = !!params.tools?.length && params.toolProtocol === "text";
  const queue: QueueItem[] = candidates.map((cand) => ({
    cand,
    quirks: quirksFor(cand.route),
    omitTools: startInText,
    textTools: startInText,
  }));
  const asked = new Set<Asked>();
  /** A plain question: it is answered at once, or somebody else is asked. */
  const quick = freeHere && params.thinkingTokens === 0;
  const calm = freeHere && wantsIndian(lastAsked(params.messages));
  /** Several free models stand ready, so a busy one can be asked again and silence has an end. */
  const several = freeHere && new Set(candidates.map((c) => c.model.id)).size > 1;
  /** An error a provider sent inside a stream that had said nothing else. */
  let refusal: RouterError | null = null;
  /** Providers that said, during this request, that the operator's allowance is used up. */
  const spentLanes = new Map<ProviderId, number>();
  let scarceAsked = 0;

  /** A refusal counts against the allowance like an answer, and may say that it is used up. */
  const refusedBy = (cand: ResolvedRoute, status: number | undefined, said: string) => {
    if (!isOperators(cand)) return;
    const lane = cand.route.provider;
    recordLaneSpend(lane, undefined, { requests: 1 });
    const spent = spentFrom(status, said);
    if (!spent) return;
    spentLanes.set(lane, msUntilReset(spent, Date.now()));
    noteSpent(lane, spent);
  };

  /** What may still be asked, on whose key; null when it would only be refused, or cost too much. */
  const allowed = (item: QueueItem): QueueItem | null => {
    const { cand } = item;
    if (!isOperators(cand)) return item;
    if (spentLanes.has(cand.route.provider)) {
      const own = onOwnKey(cand, params.userKeys);
      return own && { ...item, cand: own };
    }
    if (!freeHere || !isScarce(cand.route.provider)) return item;
    return scarceAsked++ < (params.aside ? 1 : MOST_SCARCE) ? item : null;
  };

  /** Make one request to one route. */
  const ask = (item: QueueItem): Asked => {
    const { cand, quirks, omitTools } = item;
    const textTools = !!item.textTools;
    // In text mode the transcript itself has to change: a route that will not
    // take `tools` will not take `tool_calls` or `role: "tool"` messages either.
    const attemptParams: StreamParams = {
      ...params,
      ...(textTools && params.tools?.length ? { messages: toTextTranscript(params.messages, params.tools) } : {}),
      temperature: params.temperature ?? (calm ? CALM : undefined),
      thinkingTokens: freeHere && cand.model.capabilities.reasoning ? params.thinkingTokens : undefined,
    };
    const started = Date.now();
    let stopped = false;
    const record = (patch: Partial<RouteAttempt>) => {
      // One we stopped ourselves has not failed.
      if (stopped) return;
      attempts.push({
        provider: cand.route.provider,
        routeModel: cand.route.model,
        ms: Date.now() - started,
        ...patch,
      });
    };

    // A dedicated controller per attempt. Deliberately NOT `AbortSignal.timeout`
    // handed to `fetch`: that same signal governs the response body, so a 60 s
    // generation would be killed mid-stream by the connect deadline.
    const ac = new AbortController();
    const onCallerAbort = () => ac.abort();
    params.signal?.addEventListener("abort", onCallerAbort, { once: true });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const giveUp = setTimeout(() => ac.abort(), PATIENT_DEADLINE_MS);

    // Free routes get one short window from the moment of asking. A metered one
    // gets the longer two-part wait, because a second request may cost money.
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let goneQuiet = () => {};
    const quiet = new Promise<void>((resolve) => {
      goneQuiet = resolve;
    });
    const waitFor = (ms: number) => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(goneQuiet, ms);
    };
    waitFor(
      !freeHere
        ? CONNECT_TIMEOUT_MS
        : troubleWith(cand.route) === "slow"
          ? FREE_PATIENCE_AFTER_TROUBLE_MS
          : quick
            ? FREE_PATIENCE_QUICK_MS
            : FREE_PATIENCE_MS,
    );

    const body =
      cand.runtime.protocol === "anthropic"
        ? buildAnthropicBody(cand.route, attemptParams, omitTools, quirks)
        : buildBody(cand.route, attemptParams, quirks, omitTools);

    /** Settles with `p`, or rejects as soon as this request is aborted. */
    const orAborted = <T,>(p: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
        if (ac.signal.aborted) return onAbort();
        ac.signal.addEventListener("abort", onAbort, { once: true });
        p.then(resolve, reject).finally(() => ac.signal.removeEventListener("abort", onAbort));
      });

    const run = async (): Promise<Outcome> => {
      let res: Response;
      try {
        res = await fetch(endpointFor(cand.runtime.protocol, cand.runtime.baseUrl), {
          method: "POST",
          headers: cand.runtime.headers,
          body: JSON.stringify(body),
          signal: ac.signal,
        });
      } catch (err) {
        // A caller abort is the user pressing stop — never failover, never mask it.
        if (params.signal?.aborted) throw err;
        record({ error: ac.signal.aborted ? "timeout" : "network", detail: (err as Error).message });
        return { kind: "failed" };
      }

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        refusedBy(cand, res.status, text);
        const own = isOperators(cand) && spentLanes.has(cand.route.provider) ? onOwnKey(cand, params.userKeys) : null;
        if (own) return { kind: "requeue", item: { ...item, cand: own } };
        // Retry this same route without `tools` before giving up on it. Without
        // this, a route that rejects tool calling is spent rather than
        // downgraded — and since most NIM-only models have exactly one route, the
        // queue empties and the whole turn fails with `all_routes_failed` instead
        // of answering. The retry costs one round trip on a request that streamed
        // nothing and is not billed.
        if (!omitTools && params.tools?.length && rejectsTools(res.status, text)) {
          // In `auto` the tools are kept and moved into the prompt instead.
          return {
            kind: "requeue",
            item: { cand, quirks, omitTools: true, textTools: params.toolProtocol === "auto" },
          };
        }
        // Same remedy for any other single field. Each retry gives up something
        // it had, so this cannot go on for long.
        const adapted = adaptRequest(res.status, text, body, quirks);
        if (adapted) return { kind: "requeue", item: { ...item, quirks: adapted } };
        const trouble = troubleFrom(res.status);
        if (trouble) noteTrouble(cand.route, trouble);
        record({ status: res.status, detail: scrubSecrets(text).slice(0, 200) });
        return { kind: "failed", busy: busyFrom(cand.route, res.status, text, res.headers.get("retry-after")) };
      }

      // Headers are not enough — read until it says something before committing,
      // so a provider that accepts and then hangs, or that only sends
      // keepalives, still falls through to the next route.
      if (!freeHere) waitFor(FIRST_CHUNK_TIMEOUT_MS);
      reader = res.body.getReader();
      let read: Awaited<ReturnType<typeof readUntilAnswer>>;
      try {
        read = await orAborted(readUntilAnswer(reader));
      } catch (err) {
        void reader.cancel().catch(() => undefined);
        if (params.signal?.aborted) throw err;
        record({ error: ac.signal.aborted ? "timeout" : "network", detail: (err as Error).message });
        return { kind: "failed" };
      }
      if ("empty" in read) {
        // Accepted, then said nothing at all. Not a usable answer.
        record({ status: res.status, detail: "empty stream" });
        return { kind: "failed" };
      }
      if ("refused" in read) {
        void reader.cancel().catch(() => undefined);
        ac.abort();
        const trouble = read.refused.status ? troubleFrom(read.refused.status) : undefined;
        if (trouble) noteTrouble(cand.route, trouble);
        const message = scrubSecrets(read.refused.message);
        refusedBy(cand, read.refused.status, message);
        refusal ??= new RouterError("upstream_error", message, 502, attempts);
        record({ status: res.status, detail: message.slice(0, 200) });
        return { kind: "failed", busy: busyFrom(cand.route, read.refused.status, message) };
      }
      rememberQuirks(cand.route, quirks);
      return {
        kind: "committed",
        value: {
          reader,
          provider: cand.route.provider,
          first: read.chunks,
          toolsDropped: omitTools && !textTools && !!params.tools?.length,
          textTools,
          modelId: cand.model.id,
          operatorFunded: cand.runtime.credential === "operator",
          responseHeaders: res.headers,
        },
      };
    };

    const outcome = run().finally(() => {
      clearTimeout(giveUp);
      clearTimeout(quietTimer);
      params.signal?.removeEventListener("abort", onCallerAbort);
    });
    // Only the race below looks at it, and it may be over by the time this
    // rejects.
    outcome.catch(() => undefined);

    return {
      cand,
      item,
      outcome,
      quiet,
      fresh: true,
      askedAt: started,
      stop: () => {
        stopped = true;
        ac.abort();
        void reader?.cancel().catch(() => undefined);
      },
    };
  };

  const stopAll = () => {
    for (const a of asked) {
      a.stop();
      // It was asked, so it counts against the operator's allowance all the same.
      if (a.cand.runtime.credential === "operator") {
        recordLaneSpend(a.cand.route.provider, undefined, { requests: 1 });
      }
    }
    asked.clear();
  };

  /**
   * Ask, and keep asking until somebody answers.
   *
   * One at a time while each stays inside its patience. One that runs out of it
   * is not cancelled: it goes on in the background, the next is asked as well,
   * and whoever speaks first wins. So a dead route costs seconds, and a model
   * that really needs a minute is still waited for when nobody else answers.
   *
   * Free models cap requests per minute, and a host refuses for a while now and
   * then. So when several were asked in vain, the busy ones are asked again
   * while the silent ones are waited for, up to an end.
   */
  const race = async function* (): AsyncGenerator<RouterEvent, Committed | null, unknown> {
    let because: "slow" | "failed" = "failed";
    const again = askAgain<QueueItem>(MOST_AGAIN);
    const began = Date.now();
    let lastNew = began;
    for (;;) {
      if (params.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const now = Date.now();
      if (![...asked].some((a) => a.fresh)) {
        const next = queue.shift() ?? again.due(now);
        const item = next && allowed(next);
        if (next && !item) continue;
        if (next && item) {
          const second = again.wasRefused(next);
          const known = attempts.length > 0 || asked.size > 0;
          asked.add(ask(item));
          if (!second) lastNew = now;
          if (params.freeSwap && known && (second || item.cand.model.id !== model.id)) {
            yield { type: "asking", model: item.cand.model.id, because: second ? "again" : because };
          }
        }
      }
      const soonest = again.at();
      if (asked.size === 0 && soonest === undefined) return null;
      const end = several ? Math.max(began + ALL_SILENT_MS, lastNew + LAST_ASKED_MS) : Infinity;
      if (now >= end) return null;

      const next = soonest !== undefined && ![...asked].some((a) => a.fresh) ? Math.min(end, soonest) : end;
      const clock = next < Infinity ? alarm(next - now, params.signal) : null;
      const first = await Promise.race([
        ...[...asked].flatMap((a) => {
          const settled = a.outcome.then((out): { a: Asked; out: Outcome | null } => ({ a, out }));
          return a.fresh ? [settled, a.quiet.then(() => ({ a, out: null }))] : [settled];
        }),
        ...(clock ? [clock.rings.then(() => null)] : []),
      ]).finally(() => clock?.stop());
      if (!first) continue;
      const { a, out } = first;
      if (!out) {
        a.fresh = false;
        because = "slow";
        // A moment's silence says little. If another overtakes it, that is noted below.
        if (!quick) noteTrouble(a.cand.route, "slow");
        continue;
      }
      asked.delete(a);
      if (out.kind === "committed") {
        // Good time is the full patience, even for a route on a shorter one.
        if (Date.now() - a.askedAt <= FREE_PATIENCE_MS) noteAnswer(a.cand.route);
        if (quick) for (const late of asked) if (!late.fresh) noteTrouble(late.cand.route, "slow");
        return out.value;
      }
      if (out.kind === "requeue") {
        queue.unshift(out.item);
        continue;
      }
      because = "failed";
      if (several && out.busy) again.refused(a.item, out.busy);
    }
  };

  const nobody = (): RouterError => {
    // Every provider there was to ask is used up: that has a time when it ends, and "try again" is no help before.
    const over = candidates.every((c) => isOperators(c) && spentLanes.has(c.route.provider));
    if (freeHere && over) return freeUsedUp(Math.min(...spentLanes.values()), attempts);
    const verdict = refusal ?? aggregateFailure(model, attempts, params.userKeys);
    // What only the person can put right, or what is wrong with the request, is said as it is.
    if (!several || verdict.code === "provider_key_invalid" || verdict.code === "no_credit" || attempts.some((a) => aboutTheRequest(a.status))) return verdict;
    return new RouterError(
      "nobody_answered",
      `None of the free models${holdsPictures(params.messages) ? " that can see pictures" : ""} is answering right now. Try again in a few minutes, or pick a model on your own key.`,
      503,
      attempts,
    );
  };

  let committed: Committed;
  try {
    const first = yield* race();
    if (!first) throw nobody();
    committed = first;
  } finally {
    // Whoever is still thinking has lost, or the caller has gone.
    stopAll();
  }

  const readUsage = (u: any): Usage | null => {
    if (!u) return null;
    // Where image-output tokens land is not standardized — chat-completions
    // never had a field for them, so each provider put them somewhere
    // plausible. All three spellings below are read and the first finite one
    // wins; an absent count simply means the turn is priced as plain text.
    const details = u.completion_tokens_details ?? u.output_tokens_details;
    const imageTokens = [
      details?.image_tokens,
      details?.image_output_tokens,
      u.image_tokens,
    ].find((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
    return {
      promptTokens: u.prompt_tokens,
      completionTokens: u.completion_tokens,
      totalTokens: u.total_tokens,
      ...(imageTokens ? { imageTokens } : {}),
    };
  };

  /**
   * A committed stream that produced no answer at all.
   *
   * Distinguished from a normal end so the caller can fall back: a route that
   * committed and then said nothing has told us nothing except that it was the
   * wrong route.
   */
  const BARREN = Symbol("barren");

  /** Read one committed stream to its end, or report that it carried nothing. */
  const drain = async function* (
    c: Committed,
  ): AsyncGenerator<RouterEvent, typeof BARREN | undefined, unknown> {
    const reader = c.reader;
    const decoder = new TextDecoder();
    let buffer = "";
    // Anthropic streams a block's identity once and then only its deltas, so
    // the translation needs memory across frames. Inert for OpenAI.
    const frameState = newFrameState();
    const committedProtocol: WireProtocol = PROVIDERS[c.provider].protocol ?? "openai";

    // Reasoning models (DeepSeek R1/V4, o-series, gpt-oss, …) stream their
    // visible text in `reasoning_content`/`reasoning`; we surface it as a
    // separate `reasoning` stream. If a response produces NO content at all, the
    // string wrapper below falls back to reasoning so the model never appears
    // silent.
    let finishReason: string | undefined;
    // Tool calls arrive as fragments. Each is announced as soon as it has a
    // name, its arguments are relayed as they stream, and the complete call is
    // still emitted once at the end — that last event is the contract older
    // consumers rely on.
    interface ToolSlot {
      /** Always set: the provider's id, or one generated here when it sent none. */
      id: string;
      /** The id the provider itself gave, used to tell two index-less calls apart. */
      providerId: string;
      name: string;
      args: string;
      started: boolean;
      /** Parsed out of text, so its arguments arrive all at once at the end. */
      whole?: boolean;
      extra?: unknown;
    }
    const offeredNames = (params.tools ?? []).map((t) => t.function.name);
    const slots: ToolSlot[] = [];
    const slotByIndex = new Map<number, ToolSlot>();
    /** Anything the caller could actually show or act on. */
    let answered = false;

    const openSlot = (providerId: string): ToolSlot => {
      const slot: ToolSlot = {
        id: providerId || newToolCallId(),
        providerId,
        name: "",
        args: "",
        started: false,
      };
      slots.push(slot);
      return slot;
    };

    /** Announce a slot once its name is known, with whatever arguments were buffered. */
    const startSlot = function* (slot: ToolSlot): Generator<RouterEvent> {
      if (slot.started || !slot.name) return;
      slot.started = true;
      // A route that has announced a call has answered. Without this, a stream
      // that ends right after could be judged BARREN and fail over — after the
      // caller has already been shown the call.
      answered = true;
      yield { type: "tool_call_start", id: slot.id, index: slots.indexOf(slot), name: slot.name };
      if (slot.args && !slot.whole) yield { type: "tool_call_delta", id: slot.id, argsDelta: slot.args };
    };

    // Calls the model wrote as text. Always on when tools were offered: in text
    // mode it is the protocol, and in native mode it salvages the turn where a
    // model that was handed real tools wrote the envelope into its answer
    // instead — otherwise the user is shown raw `<tool_call>` markup and nothing
    // runs.
    const textParser =
      params.tools?.length && !c.toolsDropped
        ? createTextToolParser({
            tools: params.tools,
            resolveName: (n) => resolveToolName(n, offeredNames),
            anyName: c.textTools,
          })
        : null;
    let textCalls = 0;
    /** Announced from the opening of a block in the text, before its arguments are known. */
    let opened: ToolSlot | null = null;
    const discardOpened = () => {
      if (opened) slots.splice(slots.indexOf(opened), 1);
      opened = null;
    };

    const takeParsed = function* (chunk: ParsedChunk): Generator<RouterEvent> {
      if (chunk.text) {
        answered = true;
        yield { type: "token", text: chunk.text };
      }
      for (const call of chunk.calls) {
        // The block announced earlier is always the first to complete.
        const announced = opened as ToolSlot | null;
        const slot = announced?.name === call.name ? announced : openSlot("");
        if (slot === announced) opened = null;
        slot.name = call.name;
        slot.args = call.arguments;
        slot.whole = true;
        textCalls++;
        yield* startSlot(slot);
      }
      // It turned out to be text after all.
      if (chunk.text || chunk.calls.length) discardOpened();
      if (chunk.opening) {
        const slot = openSlot("");
        slot.name = chunk.opening;
        slot.whole = true;
        opened = slot;
        yield* startSlot(slot);
      }
    };

    const thinking = createThinkSplitter();
    const takeContent = function* (part: { text: string; reasoning: string }): Generator<RouterEvent> {
      if (part.reasoning) {
        answered = true;
        yield { type: "reasoning", text: part.reasoning };
      }
      if (!part.text) return;
      if (textParser) {
        yield* takeParsed(textParser.push(part.text));
      } else {
        answered = true;
        yield { type: "token", text: part.text };
      }
    };

    const reasoningDetails: Record<string, unknown>[] = [];

    const flushTools = function* (): Generator<RouterEvent> {
      yield* takeContent(thinking.flush());
      if (textParser) yield* takeParsed(textParser.flush());
      discardOpened();
      if (reasoningDetails.length) yield { type: "reasoning_details", details: reasoningDetails };
      for (const t of slots) {
        if (t.name || t.args) {
          answered = true;
          yield {
            type: "tool_call",
            call: { id: t.id, name: t.name, arguments: t.args, ...(t.extra !== undefined ? { extra_content: t.extra } : {}) },
          };
        }
      }
      // A turn that ended by calling tools should say so, whichever way the
      // calls travelled.
      if (textCalls > 0 && finishReason !== "length") finishReason = "tool_calls";
    };

    // The chunks consumed to commit this route are replayed here, so no tokens
    // are lost to the read-ahead above.
    const replay = [...c.first];
    let stalled = false;

    // De-duplicated across the whole stream, not per delta: providers repeat the
    // finished image on the final chunk, and some send it on both `delta` and
    // `message`.
    const seenImages = new Set<string>();
    let imageCount = 0;

    try {
      for (;;) {
        let value: Uint8Array | undefined;
        if (replay.length) {
          value = replay.shift();
        } else {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await readWithTimeout(reader, idleTimeoutFor(getModelById(c.modelId) ?? model));
          } catch (e) {
            if (params.signal?.aborted) throw e;
            // Past the first chunk the caller has already seen output, so
            // failing over is not an option — end the stream and say why.
            if (e instanceof ReadTimeout) {
              stalled = true;
              break;
            }
            throw e;
          }
          if (chunk.done) break;
          value = chunk.value;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const raw of lines) {
          const line = raw.trim();
          if (!line || !line.startsWith("data:")) continue;
          // Translate the frame into the OpenAI chunk shape. Identity for
          // OpenAI providers, so this path is unchanged for every existing
          // model; `null` means a frame that carries nothing (keepalives).
          const data = normalizeFrame(committedProtocol, line.slice(5).trim(), frameState);
          if (data === null) continue;
          if (data === "[DONE]") {
            yield* flushTools();
            if (!answered) return BARREN;
            yield { type: "done", finishReason };
            return undefined;
          }
          try {
            const json = JSON.parse(data);

            // A provider error delivered *inside* the stream. `choices` is
            // absent on these, so every field below reads as empty and the turn
            // used to end looking like a model that had nothing to say. Seen
            // live: an OpenRouter free route erroring mid-build, reported to the
            // user as a blank assistant message.
            const err = json.error;
            if (err && (typeof err === "string" || err.message || err.code)) {
              throw new RouterError(
                "upstream_error",
                typeof err === "string"
                  ? err
                  : (err.message ?? `${c.provider} reported an error mid-stream.`),
                502,
                attempts,
              );
            }

            const choice = json.choices?.[0];
            const delta = choice?.delta ?? {};
            if (choice?.finish_reason) finishReason = choice.finish_reason;

            // Guarded on the type, not just on truthiness: `content` is an array
            // of typed parts when the model emits an image, and yielding that as
            // a token would put "[object Object]" in the transcript.
            const content: unknown = delta.content;
            const reasoning: string | undefined = delta.reasoning_content ?? delta.reasoning;
            if (typeof content === "string" && content) yield* takeContent(thinking.push(content));
            if (Array.isArray(delta.reasoning_details)) mergeReasoningDetails(reasoningDetails, delta.reasoning_details);
            if (reasoning) {
              answered = true;
              yield { type: "reasoning", text: reasoning };
            }

            // Image output. Checked on the message as well as the delta: a
            // provider that does not stream images still sends them, once, on a
            // final non-delta choice.
            for (const image of [...readImages(delta), ...readImages(choice?.message)]) {
              if (imageCount >= MAX_IMAGES_PER_TURN) break;
              if (seenImages.has(image.url)) continue;
              seenImages.add(image.url);
              imageCount++;
              answered = true;
              yield { type: "image", image };
            }

            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                let slot: ToolSlot | undefined;
                if (typeof tc.index === "number") {
                  slot = slotByIndex.get(tc.index);
                  if (!slot) {
                    slot = openSlot(tc.id ?? "");
                    slotByIndex.set(tc.index, slot);
                  }
                } else {
                  // No index. Some hosts omit it, and reading that as index 0
                  // merged every parallel call into one with concatenated
                  // arguments. A fragment carrying a different id is a new call;
                  // one with no id continues the call in progress.
                  const last = slots[slots.length - 1];
                  slot =
                    last && !last.whole && (!tc.id || !last.providerId || tc.id === last.providerId)
                      ? last
                      : openSlot(tc.id ?? "");
                }
                if (tc.id && !slot.providerId) {
                  slot.providerId = tc.id;
                  if (!slot.started) slot.id = tc.id;
                }
                if (tc.function?.name && !slot.name) slot.name = tc.function.name;
                if (tc.extra_content !== undefined) slot.extra = tc.extra_content;
                const fragment: string = tc.function?.arguments ?? "";
                if (fragment) slot.args += fragment;
                if (!slot.started) yield* startSlot(slot);
                else if (fragment) yield { type: "tool_call_delta", id: slot.id, argsDelta: fragment };
              }
            }

            const usage = readUsage(json.usage);
            if (usage) {
              // Remembered rather than counted here: providers differ in how
              // many usage frames they send and which fields each carries
              // (Anthropic splits prompt and completion across two), so the
              // running maximum of each field is the only shape that is right
              // for all of them. Counted once, after the stream ends.
              billedPrompt = Math.max(billedPrompt, usage.promptTokens ?? 0);
              billedCompletion = Math.max(billedCompletion, usage.completionTokens ?? 0);
              yield { type: "usage", usage };
            }
          } catch (e) {
            if (e instanceof RouterError) throw e;
            // partial JSON across chunks — ignore; it'll arrive next read
          }
        }
      }

      // Stream ended without an explicit [DONE], or stalled past the idle timeout.
      yield* flushTools();
      if (!answered && !stalled) return BARREN;
      yield { type: "done", finishReason: stalled ? "stalled" : finishReason };
      return undefined;
    } finally {
      // Release the connection on every exit path, including the consumer
      // abandoning the generator — otherwise a stopped chat leaks a socket.
      await reader.cancel().catch(() => undefined);
    }
  };

  // A route that committed and then turned out to carry nothing has not
  // answered. Rare, now that committing takes a first word, but a stream can
  // still open with something that parses to nothing.
  for (;;) {
    // Count the spend the moment a route commits, not when it finishes: the
    // request has already been made by then, and a caller that disconnects
    // mid-stream still cost the operator's allowance. Awaiting a counter while
    // a stream is waiting to be read would be the wrong trade, so this is
    // fire-and-forget by contract — see `bumpUsage`.
    //
    // Once per committed route, which is exactly right: a BARREN failover
    // re-enters this loop with a different `committed`, and that second route
    // really was a second request.
    if (committed.operatorFunded) {
      recordLaneSpend(committed.provider, committed.responseHeaders, { requests: 1 });
    }

    const servedBy = committed.modelId !== params.modelId ? committed.modelId : undefined;
    if (committed.provider !== preferred || committed.provider !== candidates[0].route.provider || servedBy) {
      yield {
        type: "provider",
        provider: committed.provider,
        ...(servedBy ? { model: servedBy } : {}),
      };
    }
    if (committed.textTools) yield { type: "tool_protocol", protocol: "text" };
    // Before the first token, so the caller can say so at the top of the turn
    // rather than explaining afterwards why the model ignored every tool it was
    // supposedly given.
    if (committed.toolsDropped) {
      yield { type: "capability", capability: "tools", supported: false };
    }

    const outcome = yield* drain(committed);
    if (outcome !== BARREN) break;

    attempts.push({
      provider: committed.provider,
      routeModel: model.id,
      ms: 0,
      detail: "committed but streamed no answer",
    });
    const next = yield* race();
    stopAll();
    if (!next) throw nobody();
    committed = next;
  }

  // Tokens, now that the stream has reported them. A second write rather than a
  // larger first one: a caller who disconnects mid-stream never reaches here,
  // and their request must still have been counted. Best-effort by design —
  // token ceilings (Groq's tpm, Mistral's whole tpMonth tier) would otherwise
  // read zero forever, which is worse than reading slightly low.
  const billedTokens = billedPrompt + billedCompletion;
  if (committed.operatorFunded && billedTokens > 0) {
    recordLaneSpend(committed.provider, undefined, { requests: 0, tokens: billedTokens });
  }
}

/**
 * Stream a chat completion as plain content deltas. Back-compat wrapper over
 * {@link streamChatEvents}: yields visible text, and if a reasoning model emits
 * NO content at all, flushes the buffered reasoning at the end so it's never
 * silent.
 */
export async function* streamChat(
  params: StreamParams,
): AsyncGenerator<string, void, unknown> {
  let emittedContent = false;
  let reasoningBuf = "";
  for await (const ev of streamChatEvents(params)) {
    if (ev.type === "token") {
      emittedContent = true;
      yield ev.text;
    } else if (ev.type === "reasoning") {
      reasoningBuf += ev.text;
    }
  }
  if (!emittedContent && reasoningBuf) yield reasoningBuf;
}

/** Convenience: collect a full (non-streamed) completion. */
export async function completeChat(params: StreamParams): Promise<string> {
  let out = "";
  for await (const delta of streamChat(params)) out += delta;
  return out;
}

/** Resolve which provider would actually serve a model right now (for UI). */
export function routeProviderFor(
  modelId: string,
  userKeys?: UserKeys,
): ProviderId | null {
  const model = getModelById(modelId);
  if (!model) return null;
  const availability = modelAvailability(model, routeEnv(userKeys));
  if (availability.kind === "free" || availability.kind === "your_key") {
    return availability.route.provider;
  }
  return null;
}
