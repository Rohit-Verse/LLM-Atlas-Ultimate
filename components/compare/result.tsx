"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useGo } from "@/components/workbench/use-go";
import { textFile } from "@/lib/chat/carry";
import { withNames } from "@/lib/compare/synthesis";
import type { CompareRun } from "@/lib/compare/types";
import { answered, asMarkdown, stopped } from "@/lib/compare/view";

/** What the answers come to, who said what, and where to go from here. */
export function Result({ run, notes, nameOf, onAgain, onMerge }: { run: CompareRun; notes: string[]; nameOf: (laneId: string) => string; onAgain?: () => void; onMerge?: () => void }) {
  const { startNew } = useGo();
  const s = run.synthesis;
  const lanes = answered(run);
  const say = (t: string) => withNames(t, s?.labels, nameOf);
  if (!lanes.length) {
    return onAgain ? (
      <Button className="mt-4" onClick={onAgain}>
        Ask again
      </Button>
    ) : null;
  }
  const failed = run.stages.synthesis.status === "error" || (!s && lanes.length > 1);

  const copy = () =>
    void navigator.clipboard.writeText(s?.answer ? say(s.answer) : asMarkdown(run, nameOf)).then(
      () => toast("Copied"),
      () => toast("The browser did not allow copying", { tone: "error" }),
    );

  return (
    <section aria-label="Result" className="mt-4 rounded-xl border border-border bg-surface px-5 py-5 sm:px-6">
      {s?.answer && (
        <>
          <h2 className="mb-2 text-lg font-semibold">{lanes.length === 2 ? "The best of both" : `The best of all ${lanes.length}`}</h2>
          <Markdown className="max-w-[70ch] text-body">{say(s.answer)}</Markdown>
          {s.truncated && <p className="mt-2 text-sm text-muted-foreground">This text ends early. The answers above are complete.</p>}
        </>
      )}
      {failed && (
        <p className="text-sm text-soft">
          {stopped(run) ? "Stopped before the answers were put together." : run.stages.synthesis.status === "pending" ? "The answers have not been put together yet." : "The answers could not be put together this time. They are all above."}
          {onMerge && (
            <Button size="sm" className="ml-3" onClick={onMerge}>
              Put them together
            </Button>
          )}
        </p>
      )}

      {!!s?.points?.length && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-2 pr-3 text-left font-medium">
                  What each one says
                </th>
                {lanes.map((l) => (
                  <th key={l.id} scope="col" className="min-w-24 px-2 py-2 text-center font-medium">
                    {nameOf(l.id)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.points.map((p) => (
                <tr key={p.text} className="border-b border-border last:border-0">
                  <th scope="row" className="min-w-40 py-2.5 pr-3 text-left font-normal">
                    {say(p.text)}
                  </th>
                  {lanes.map((l) => (
                    <td key={l.id} className="px-2 text-center">
                      {p.laneIds.includes(l.id) ? <Check role="img" aria-label="Yes" className="mx-auto size-4 text-chart-1" /> : <span role="img" aria-label="No" className="text-muted-foreground">–</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {s && s.agreements.length + s.divergences.length + s.caveats.length > 0 && (
        <div className="mt-5 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
          <Points title="They agree on" items={s.agreements.map(say)} />
          <Points title="They differ on" items={s.divergences.map(say)} />
          <Points title="Least certain" items={s.caveats.map(say)} />
        </div>
      )}
      {notes.length > 0 && <p className="mt-4 max-w-[70ch] text-sm text-muted-foreground">{notes.join(" ")}</p>}

      <div className="mt-5 flex flex-wrap gap-2 first:mt-0">
        <Button variant="primary" onClick={() => startNew("chat", undefined, { files: [textFile(`Comparison, ${run.config.question}`, asMarkdown(run, nameOf))] })}>
          Continue in Chat
        </Button>
        <Button onClick={copy}>Copy</Button>
        {onAgain && <Button onClick={onAgain}>Ask again</Button>}
      </div>
    </section>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-soft marker:text-faint">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
