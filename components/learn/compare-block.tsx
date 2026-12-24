import { CircleCheck, CircleX } from "lucide-react";
import type { CompareSide } from "@/lib/learn/types";
import { RichText } from "./rich-text";

/** The weaker way and the better way side by side, and why. */
export function CompareBlock({ title, bad, good, verdict }: { title?: string; bad: CompareSide; good: CompareSide; verdict: string }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-border bg-surface text-body">
      {title && <figcaption className="border-b border-border px-4 py-2.5 font-semibold">{title}</figcaption>}
      <div className="grid sm:grid-cols-2">
        <Side side={bad} />
        <Side side={good} good />
      </div>
      <p className="border-t border-border px-4 py-3 text-soft">{verdict}</p>
    </figure>
  );
}

function Side({ side, good }: { side: CompareSide; good?: boolean }) {
  const Icon = good ? CircleCheck : CircleX;
  return (
    <div className={good ? "border-border p-4 max-sm:border-t sm:border-l" : "p-4"}>
      <p className="mb-2 flex items-center gap-2 font-medium">
        <Icon className={good ? "size-4 shrink-0 text-success" : "size-4 shrink-0 text-danger"} aria-label={good ? "Better" : "Weaker"} />
        {side.label}
      </p>
      {side.code && (
        <pre className="mb-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed">
          <code>{side.code}</code>
        </pre>
      )}
      <RichText className="text-sm text-soft">{side.text}</RichText>
    </div>
  );
}
