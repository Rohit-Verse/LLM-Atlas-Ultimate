"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Segmented } from "@/components/ui/segmented";
import { termId } from "@/lib/learn/practice";
import type { Block, KeyTerm, Tone } from "@/lib/learn/types";
import { useLearnStore } from "@/lib/store/learn-store";
import { cn } from "@/lib/utils";
import { AnnotatedBlock } from "./annotated-block";
import { CompareBlock } from "./compare-block";
import { ExerciseBlock } from "./exercise-block";
import { FormulaBlock } from "./formula-block";
import { LiveCell } from "./live-cell";
import { PredictBlock, SortBlock } from "./practice-blocks";
import { QuizBlock } from "./quiz-block";
import { RichText } from "./rich-text";
import { LessonViz } from "./viz";

/** Most lessons have no drawing of this kind, so its code waits for one that does. */
const Figure = dynamic(() => import("./figure").then((m) => m.Figure), {
  loading: () => <div className="h-40 w-full rounded-xl border border-border bg-surface" aria-hidden />,
});

/** The address of a heading within its lesson. */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

export function BlockView({ block, keyTerms, lessonId }: { block: Block; keyTerms?: KeyTerm[]; lessonId?: string }) {
  switch (block.type) {
    case "p":
      return <RichText className="text-pretty">{block.text}</RichText>;
    case "h":
      return <Heading text={block.text} id={block.id} />;
    case "callout":
      return <Callout tone={block.tone} title={block.title} text={block.text} />;
    case "code":
      return <CodeBlock lang={block.lang} code={block.code} caption={block.caption} />;
    case "table":
      return <DataTable head={block.head} rows={block.rows} caption={block.caption} />;
    case "steps":
      return <StepList title={block.title} steps={block.steps} />;
    case "viz":
      return <LessonViz viz={block.viz} caption={block.caption} />;
    case "figure":
      return <Figure figure={block.figure} caption={block.caption} />;
    case "compare":
      return <CompareBlock title={block.title} bad={block.bad} good={block.good} verdict={block.verdict} />;
    case "formula":
      return <FormulaBlock expr={block.expr} where={block.where} note={block.note} />;
    case "annotated":
      return <AnnotatedBlock text={block.text} notes={block.notes} lang={block.lang} />;
    case "keyterms":
      return <KeyTermList terms={keyTerms ?? []} lessonId={lessonId} />;
    case "live":
      return <LiveCell prompt={block.prompt} note={block.note} system={block.system} />;
    case "predict":
      return <PredictBlock block={block} />;
    case "sort":
      return <SortBlock block={block} />;
    case "quiz":
      return <QuizBlock block={block} />;
    case "exercise":
      return <ExerciseBlock block={block} />;
  }
}

function Heading({ text, id }: { text: string; id?: string }) {
  const slug = id ?? headingId(text);
  return (
    <h2 id={slug} className="group scroll-mt-4 pt-4 text-lg font-semibold">
      <a href={`#${slug}`} className="underline-offset-4 hover:underline">
        {text}
      </a>
    </h2>
  );
}

/** What kind of remark it is, in words rather than in a colour. */
const SAYS: Record<Tone, string> = { info: "", insight: "", warn: "Careful. ", success: "", plain: "In plain words. " };

function Callout({ tone = "info", title, text }: { tone?: Tone; title: string; text: string }) {
  return (
    <aside className={cn("border-l-2 pl-4", tone === "warn" ? "border-chart-2" : "border-border-strong")}>
      <p className="font-semibold">
        {SAYS[tone]}
        {title}
      </p>
      <RichText className="mt-1 text-body text-soft">{text}</RichText>
    </aside>
  );
}

function CodeBlock({ lang, code, caption }: { lang: string; code: string; caption?: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      () => {},
    );
  return (
    <figure className="overflow-hidden rounded-xl border border-border bg-surface">
      <figcaption className="flex items-center gap-2 border-b border-border py-1 pl-4 pr-1.5 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{caption ?? lang}</span>
        <IconButton label={copied ? "Copied" : "Copy the code"} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </figcaption>
      <pre tabIndex={0} className="overflow-x-auto px-4 py-3 font-mono text-[0.8125rem] leading-relaxed">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

function DataTable({ head, rows, caption }: { head: string[]; rows: string[][]; caption?: string }) {
  return (
    <figure>
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-body leading-normal">
          <thead className="text-sm text-muted-foreground">
            <tr className="border-b border-border">
              {head.map((h) => (
                <th key={h} scope="col" className="py-2 pr-5 font-normal">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-border">
                {row.map((cell, j) => (
                  <td key={j} className={cn("py-2.5 pr-5 align-top", j ? "text-soft" : "font-medium")}>
                    <RichText>{cell}</RichText>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {caption && <figcaption className="mt-2 text-sm text-muted-foreground">{caption}</figcaption>}
    </figure>
  );
}

function StepList({ title, steps }: { title?: string; steps: { title: string; text: string }[] }) {
  return (
    <div>
      {title && <p className="mb-2 font-semibold">{title}</p>}
      <ol className="grid gap-3">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)]">
            <span className="tnum text-muted-foreground">{i + 1}</span>
            <span>
              <span className="font-medium">{s.title}</span>
              <RichText className="text-body text-soft">{s.text}</RichText>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The words of the lesson: to look up, or to try yourself on. */
function KeyTermList({ terms, lessonId }: { terms: KeyTerm[]; lessonId?: string }) {
  const [way, setWay] = React.useState<"read" | "try">("read");
  if (!terms.length) return null;
  return (
    <section aria-label="Words to know">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Words to know</h2>
        {lessonId && (
          <Segmented
            label="How to use the list"
            value={way}
            onChange={setWay}
            options={[
              { value: "read", label: "Read" },
              { value: "try", label: "Try yourself" },
            ]}
          />
        )}
      </div>
      {way === "read" || !lessonId ? (
        <dl className="border-t border-border text-body">
          {terms.map((t) => (
            <div key={t.term} className="gap-5 border-b border-border py-2.5 sm:grid sm:grid-cols-[11rem_minmax(0,1fr)]">
              <dt className="font-medium">{t.term}</dt>
              <dd className="text-soft">{t.definition}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <Words terms={terms} lessonId={lessonId} />
      )}
    </section>
  );
}

function Words({ terms, lessonId }: { terms: KeyTerm[]; lessonId: string }) {
  const recordPractice = useLearnStore((s) => s.recordPractice);
  const [at, setAt] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [known, setKnown] = React.useState(0);
  const term = terms[at];
  const say = (knew: boolean) => {
    recordPractice(termId(lessonId, term.term), knew);
    setKnown(known + (knew ? 1 : 0));
    setOpen(false);
    setAt(at + 1);
  };
  return (
    <div className="rounded-xl border border-border bg-surface px-5 py-7 text-center text-body">
      {!term ? (
        <>
          <p className="font-semibold">
            {known} of {terms.length} known
          </p>
          <p className="mt-1 text-soft">{known === terms.length ? "All of them." : "The others come back sooner in Practice."}</p>
          <Button
            className="mt-4"
            onClick={() => {
              setAt(0);
              setKnown(0);
            }}
          >
            Once more
          </Button>
        </>
      ) : (
        <>
          <p className="tnum text-sm text-muted-foreground">
            {at + 1} of {terms.length}
          </p>
          <p className="mt-1 text-lg font-semibold">{term.term}</p>
          {open ? (
            <>
              <p className="mx-auto mt-2 max-w-[56ch] text-soft">{term.definition}</p>
              <div className="mt-4 flex justify-center gap-2">
                <Button onClick={() => say(false)}>Not yet</Button>
                <Button variant="primary" onClick={() => say(true)}>
                  I knew it
                </Button>
              </div>
            </>
          ) : (
            <Button className="mt-4" onClick={() => setOpen(true)}>
              Show the meaning
            </Button>
          )}
        </>
      )}
    </div>
  );
}
