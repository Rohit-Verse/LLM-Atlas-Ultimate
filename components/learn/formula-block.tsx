import { RichText } from "./rich-text";

/** A formula with every sign in it explained. Plain text: these fit on a line. */
export function FormulaBlock({ expr, where, note }: { expr: string; where: { sym: string; meaning: string }[]; note?: string }) {
  return (
    <figure className="rounded-xl border border-border bg-surface px-4 py-4 text-body">
      <p tabIndex={0} className="overflow-x-auto whitespace-pre py-1 text-center font-mono text-body">{expr}</p>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border pt-3 text-sm">
        {where.map((w) => (
          <div key={w.sym} className="contents">
            <dt className="text-right font-mono">{w.sym}</dt>
            <dd className="text-soft">{w.meaning}</dd>
          </div>
        ))}
      </dl>
      {note && <RichText className="mt-3 text-sm text-muted-foreground">{note}</RichText>}
    </figure>
  );
}
