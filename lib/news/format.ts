import type { VerificationLevel } from "./types";

// Presentation helpers. Pure, so they can be used from server components and
// client components alike, and tested without a DOM.

/**
 * An absolute, locale-stable timestamp.
 *
 * This is what the server renders. `toLocaleDateString` with an explicit locale
 * and time zone is deliberate: the default would use the *server's* locale
 * during SSR and the *browser's* during hydration, which is a guaranteed
 * mismatch on a page full of timestamps.
 */
export function absoluteTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A compact relative age: "12m", "4h", "3d".
 *
 * CLIENT-ONLY. Render `absoluteTime` on the server and swap to this after
 * `useMounted()`. The retired news feed froze a literal `ago: "14m"` string into
 * its data to dodge exactly this hydration mismatch; the honest fix is to render
 * something stable first and upgrade it once the client owns the DOM.
 */
export function relativeTime(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";

  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  return absoluteTime(iso);
}

/** Group key for the timeline layout: an ISO date in UTC. */
export function dayKey(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "unknown";
  return new Date(ms).toISOString().slice(0, 10);
}

/** Everything the verification badge needs, in one place. */
export interface VerificationPresentation {
  label: string;
  /** Short form for a compact row. */
  short: string;
  badge: "success" | "primary" | "default" | "amber";
  /** Long form, always rendered for screen readers even when the tooltip is not open. */
  description: string;
}

export function verificationPresentation(
  level: VerificationLevel,
  distinctDomains: number,
): VerificationPresentation {
  switch (level) {
    case "verified":
      return {
        label: "Verified",
        short: "Verified",
        badge: "success",
        description:
          "Published on the source's own domain, or corroborated across publishers including the primary source.",
      };
    case "corroborated":
      return {
        label: `${distinctDomains} sources`,
        short: `${distinctDomains}×`,
        badge: "primary",
        description: `Independently reported by ${distinctDomains} publishers on different domains.`,
      };
    case "reported":
      return {
        label: "Reported",
        short: "Reported",
        badge: "default",
        description:
          "One trusted source linking to its own article. Not yet corroborated elsewhere.",
      };
    case "unconfirmed":
      return {
        label: "Unconfirmed",
        short: "Unconfirmed",
        badge: "amber",
        description:
          "The link does not resolve to the publisher's own domain, so Atlas cannot confirm who published this.",
      };
  }
}

/** Highlight query matches in a title without dangerouslySetInnerHTML. */
export interface TextSegment {
  text: string;
  match: boolean;
}

