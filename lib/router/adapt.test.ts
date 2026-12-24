import { beforeEach, describe, expect, it } from "vitest";
import { adaptRequest, fittingMaxTokens, forgetQuirks, NO_QUIRKS, quirksFor, rememberQuirks } from "./adapt";

const SENT = { model: "m", temperature: 0.7, max_tokens: 32_000, stream_options: {}, messages: [{ role: "user", content: "x" }] };
const adapt = (text: string, sent: Record<string, unknown> = SENT, status = 400) => adaptRequest(status, text, sent, NO_QUIRKS);

describe("adaptRequest", () => {
  it("drops the optional field an error names", () => {
    expect(adapt("body -> stream_options Extra inputs are not permitted", SENT, 422)?.omit).toEqual(["stream_options"]);
    expect(adapt("Unsupported value: 'temperature' does not support 0.7 with this model.")?.omit).toEqual(["temperature"]);
  });

  it("does without a limit on thinking where the model does not know one", () => {
    const sent = { ...SENT, reasoning_budget: 1_000 };
    expect(adapt("Validation: Unsupported parameter(s): `reasoning_budget`", sent)?.omit).toEqual(["reasoning_budget"]);
    expect(adapt("reasoning.max_tokens is not supported for this model", { ...SENT, reasoning: { max_tokens: 1_000 } })?.omit).toEqual(["reasoning"]);
  });

  it("does nothing about a field that was not sent, or another kind of failure", () => {
    expect(adapt("top_k is not supported")).toBeNull();
    expect(adapt("invalid role 'tool' in messages")).toBeNull();
    expect(adapt("temperature is wrong", SENT, 500)).toBeNull();
  });

  it("renames the output limit where the provider asks for the new name", () => {
    const text = "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.";
    expect(adapt(text)).toEqual({ omit: [], completionTokens: true });
  });

  it("shrinks the output limit to what is left of the window", () => {
    const vllm =
      "'max_tokens' or 'max_completion_tokens' is too large: 32000. This model's maximum context length is 40960 tokens and your request has 10112 input tokens (32000 > 40960 - 10112).";
    expect(adapt(vllm)?.maxTokens).toBe(40_960 - 10_112 - 64);
    const openai =
      "This model's maximum context length is 128,000 tokens. However, you requested 140,000 tokens (110,000 in the messages, 30,000 in the completion).";
    expect(fittingMaxTokens(openai, 32_000)).toBe(17_936);
    expect(fittingMaxTokens("max_tokens must be less than or equal to 8192", 32_000)).toBe(8_192);
  });

  it("leaves a conversation that is too long to the caller, who can shorten it", () => {
    expect(fittingMaxTokens("maximum context length is 8192 tokens and your request has 9000 input tokens", 4_000)).toBeNull();
  });

  it("sends reasoning when it was missed, and stops when it was refused", () => {
    expect(adapt("The reasoning_content in the thinking mode must be passed back to the API.")?.reasoning).toBe("send");
    const withIt = { ...SENT, messages: [{ role: "assistant", content: "x", reasoning_content: "hm" }] };
    expect(adapt("messages.2.reasoning_content: Extra inputs are not permitted", withIt)?.reasoning).toBe("omit");
  });
});

describe("memory", () => {
  const route = { provider: "nvidia", model: "acme/one" };
  beforeEach(forgetQuirks);

  it("keeps what a route needs, but not a limit that fitted one request", () => {
    rememberQuirks(route, { omit: ["stream_options"], maxTokens: 900 });
    expect(quirksFor(route)).toEqual({ omit: ["stream_options"] });
    expect(quirksFor({ ...route, model: "other" })).toBe(NO_QUIRKS);
  });
});
