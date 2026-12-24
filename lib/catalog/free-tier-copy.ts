import type { FreeTier, ProviderMeta } from "./providers";

// Turning a `FreeTier` descriptor into the words a user actually reads.
//
// This lives on its own, and is pure, because the same sentence has to appear in
// at least three places — the Vault connect row, the model picker's badge, and
// the 402/429 copy — and three hand-written variants would drift into three
// different claims about the same tier. It is also the layer where the honesty
// rule in `quota.kind` becomes visible: `"recurring"` may say **Free**,
// `"grant"` must say **Credits**, and nothing else is allowed to decide that.
//
// Deliberately no React and no formatting classes: callers style it.

/** How a lane should be labelled, in one word. */
export type TierLabel = "Free" | "Credits" | "Your key";

/**
 * The badge word for a provider.
 *
 * A provider with no free tier at all (Anthropic, OpenAI) is "Your key" — it is
 * usable, just never free, and saying so plainly is the entire point of the
 * honest-labelling decision.
 */
export function tierLabel(meta: ProviderMeta): TierLabel {
  // The user's own machine is the one lane with no credential and no ceiling.
  if (meta.id === "local") return "Free";
  const kind = meta.freeTier?.quota.kind;
  if (kind === "recurring") return "Free";
  if (kind === "grant") return "Credits";
  return "Your key";
}

/** `1000` → `"1,000"`; `1_000_000_000` → `"1B"`. */
function amount(n: number): string {
  const short = (v: number) => v.toFixed(1).replace(/\.0$/, "");
  if (n >= 1_000_000_000) return `${short(n / 1_000_000_000)}B`;
  if (n >= 1_000_000) return `${short(n / 1_000_000)}M`;
  return n.toLocaleString("en-US");
}

/**
 * What a free tier allows, in words: "20 requests a minute and 50 a day".
 *
 * The shortest time first, because that is the one somebody notices. Tokens a
 * minute only where nothing else is known: next to requests it says little.
 */
export function tierLimits({ quota: q }: Pick<FreeTier, "quota">): string {
  const requests = [q.rpm && `${amount(q.rpm)} requests a minute`, q.rpd && `${amount(q.rpd)}${q.rpm ? "" : " requests"} a day`].filter(Boolean);
  const tokens = q.tpMonth ? `${amount(q.tpMonth)} tokens a month` : q.tpd ? `${amount(q.tpd)} tokens a day` : q.tpm && !requests.length ? `${amount(q.tpm)} tokens a minute` : "";
  const all = [...requests, tokens].filter(Boolean);
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] as string) ?? "";
}

/**
 * What a provider gives away, in a sentence or two.
 *
 *   Groq       → "Free, up to 30 requests a minute and 1,000 a day. No card is needed."
 *   OpenRouter → "Its free models need no card: up to 20 requests a minute and 50 a day. The others are charged to your own account there."
 *   Cerebras   → "$5 of credit for new accounts, then paid by use. A card is needed."
 *   Anthropic  → "Not free: what you use is charged to your own account there."
 *
 * The card and what happens to the messages are said here and not in a tooltip:
 * they are the price of a free tier, and whoever is choosing one has to know.
 */
export function tierSummary(meta: ProviderMeta): string {
  if (meta.id === "local") return "Runs on your own computer. No key and no limits.";
  const tier = meta.freeTier;
  if (!tier) return meta.billing === "operator-funded" ? "Paid for by whoever runs this Atlas." : "Not free: what you use is charged to your own account there.";

  const { quota, dataSharing } = tier;
  const most = tierLimits(tier);
  const some = quota.kind === "recurring" && tier.scope.kind !== "all";
  const given = quota.creditsUsd ? `$${amount(quota.creditsUsd)} of credit` : quota.tpMonth ? `${amount(quota.tpMonth)} tokens` : "A free amount";
  return [
    some ? `Its free models ${tier.cardRequired ? "need a card" : "need no card"}${most ? `: up to ${most}` : ""}. The others are charged to your own account there.` : quota.kind === "recurring" ? (most ? `Free, up to ${most}.` : "Free.") : `${given} for new accounts, then paid by use.`,
    some ? "" : tier.cardRequired ? "A card is needed." : "No card is needed.",
    dataSharing === "required" ? "What you send may be used for training." : dataSharing === "optional" ? "There is more for those who let it be used for training." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Whether this provider is worth offering as a "connect this to get free
 * models" suggestion — a genuinely recurring tier that costs nothing to start.
 *
 * A card requirement disqualifies it: asking for card details is not a free
 * tier in the sense a user means when they click "get free models".
 */
export function isEasyFreeLane(meta: ProviderMeta): boolean {
  const tier = meta.freeTier;
  return Boolean(tier && tier.quota.kind === "recurring" && !tier.cardRequired);
}
