/**
 * Building with a model that cannot deliver a large tool call.
 *
 * Files used to be made by calling `workspace` with `create` and the whole file
 * as an argument. This is why they no longer are: a new one is written in the
 * reply. What follows is still for a build whose tools lead to nothing at all.
 *
 * Measured against `nvidia/nemotron-3-ultra-550b-a55b`, repeatedly:
 *
 *  - **Without tools**, asked in plain prose for the same NASA landing page, it
 *    streamed 48,992 characters of well-formed HTML — NASA palette, Orbitron,
 *    a hand-built SVG of the SLS stack — in one answer.
 *  - **With tools**, asked to write that same file through `workspace create`,
 *    it emitted its reasoning ("Now I'll create the complete NASA landing page
 *    as a single HTML file."), then nothing. Three separate runs through Atlas,
 *    and two direct probes against the provider at 311 s each, one of them with
 *    `tool_choice` pinned to the function: **zero tool calls, reasoning only.**
 *
 * So the model can write the page and cannot hand it over as a JSON string
 * argument. Every capability Atlas has for long builds — the workspace, the
 * plan, the preview, the artifact history — sat behind a channel this model
 * could not use, and a build that a plain chat turn would have finished produced
 * nothing at all.
 *
 * The fallback is to ask again, with no tools, for the files as fenced blocks,
 * which are kept like any other file a reply holds (`filesIn`). The model gets
 * to answer the way it can answer, and the build still ends with real files.
 *
 * Pure: when to ask, and what for. The asking belongs to the caller.
 */

/**
 * What we ask for.
 *
 * Three things it must say, each because of a way the retry can fail:
 *
 *  - **Name the file on the fence.** Without `path=`, a multi-file answer is one
 *    artifact and the rest is lost.
 *  - **No tools.** Saying so matters even though none are offered: a model that
 *    has just spent a round trying to call one will otherwise describe the call
 *    it wanted to make instead of writing the file.
 *  - **The whole file.** A diff or an excerpt cannot be written to disk, and a
 *    model that has already reasoned about the page will happily summarise it.
 */
export const PROSE_FALLBACK_INSTRUCTION =
  "The tool call did not get through, so write the files directly in your reply instead. " +
  'Put each complete file in its own fenced code block tagged with its path, like ```html path="index.html". ' +
  "Write the entire contents of every file — no diffs, no excerpts, no placeholders, and no " +
  "commentary about tools. There are no tools available on this turn.";

/**
 * Errors there is no point retrying, in any channel.
 *
 * A missing key or an empty balance will refuse the second request exactly as it
 * refused the first, and charging the user for the attempt to find that out is
 * the opposite of helpful.
 */
export const UNRETRYABLE = new Set(["key_required", "no_credit", "provider_key_invalid"]);

/**
 * Whether a finished build round is worth retrying as prose.
 *
 * Deliberately narrow. This spends another turn's worth of tokens, so it fires
 * only when the round genuinely produced nothing usable:
 *
 *  - the provider stalled, errored, or the answer came back empty; **and**
 *  - the error is not one a second request would hit identically; **and**
 *  - nothing was written to the workspace, so there is no partial build to
 *    confuse with a fresh one.
 *
 * A round that wrote a file and then stalled is a *continuation* problem, not
 * this one, and retrying it would duplicate work the user already paid for.
 *
 * **Files, not tool calls.** The first version of this guard also refused when
 * the turn had made any tool call at all, on the reasoning that a successful
 * call means work in progress. That is wrong in exactly the case this exists
 * for: a build opens by writing its checklist with a tool, so the guard was
 * true on the first round of every real build and the fallback never fired once.
 * Watching it not fire, live, is the only reason it is written this way.
 *
 * `errorCode` is in the list because of what the provider actually said. Once
 * mid-stream error frames stopped being swallowed, the failure that had been
 * showing as a blank bubble turned out to be NVIDIA's own gateway reporting
 * `Upstream idle timeout exceeded` — its backend giving up while the 550B
 * composed a large tool-call argument. No amount of patience on this side fixes
 * that, which is precisely why there has to be another channel.
 */
export function shouldFallBackToProse(outcome: {
  stalled?: boolean;
  errored?: boolean;
  errorCode?: string;
  content?: string;
  filesWritten?: number;
}): boolean {
  if (outcome.filesWritten) return false;
  if (outcome.errorCode && UNRETRYABLE.has(outcome.errorCode)) return false;
  const empty = !outcome.content?.trim();
  return Boolean(outcome.stalled || outcome.errored || empty);
}

