import type { Reference, RefKind } from "@/lib/learn/types";
import { cn } from "@/lib/utils";

const KIND: Record<RefKind, string> = { paper: "Paper", docs: "Documentation", article: "Article", video: "Video", course: "Course", repo: "Code", spec: "Specification" };

/** Where to read on, each with the reason why. */
export function ReferenceList({ references, className }: { references: Reference[]; className?: string }) {
  return (
    <section className={cn(className)}>
      <h2 className="mb-2 text-lg font-semibold">Read on</h2>
      <ul className="border-t border-border">
        {references.map((r) => (
          <li key={r.href} className="border-b border-border">
            <a href={r.href} target="_blank" rel="noopener noreferrer" className="-mx-2.5 block rounded-lg px-2.5 py-2.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
              <span className="block font-medium">{r.title}</span>
              <span className="block text-sm text-muted-foreground">{[KIND[r.kind], r.source, r.year].filter(Boolean).join(", ")}</span>
              <span className="mt-0.5 block text-sm text-soft">{r.note}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
