/** A summit from above, as contour lines. Always the same one. */
const LINES = Array.from({ length: 13 }, (_, n) => {
  const r = n + 1;
  const points = Array.from({ length: 97 }, (_, i) => {
    const t = (i / 96) * Math.PI * 2;
    const far = r * 62 * (1 + 0.13 * Math.sin(t * 2 + r * 0.16) + 0.07 * Math.sin(t * 3 - r * 0.3) + 0.03 * Math.sin(t * 5 + r));
    return `${i ? "L" : "M"}${Math.round(720 + Math.cos(t) * far * 1.35)} ${Math.round(260 + Math.sin(t) * far * 0.62)}`;
  });
  return { d: `${points.join("")}Z`, heavy: r % 4 === 0, faint: Math.round((0.8 - r * 0.045) * 100) / 100 };
});

export function Rings({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1440 520" preserveAspectRatio="xMidYMid slice" aria-hidden className={className}>
      {LINES.map((l) => (
        <path key={l.d} d={l.d} fill="none" className="stroke-border-strong" strokeOpacity={l.faint} strokeWidth={l.heavy ? 1.8 : 1} />
      ))}
    </svg>
  );
}
