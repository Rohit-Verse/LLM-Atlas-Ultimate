/**
 * A design token as hex, read from whichever theme is on `<html>` right now.
 * The editor and the terminal take colours as hex, not as CSS variables.
 */
export function tokenHex(name: string, withHash = true): string {
  if (typeof window === "undefined") return withHash ? "#000000" : "000000";
  const parts = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const hex =
    parts.length < 3 || parts.some((n) => !Number.isFinite(n))
      ? "000000"
      : parts
          .slice(0, 3)
          .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
          .join("");
  return withHash ? `#${hex}` : hex;
}
