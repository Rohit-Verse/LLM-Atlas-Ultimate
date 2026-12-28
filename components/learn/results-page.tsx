"use client";

import * as React from "react";
import { ArrowLeft, Check, Circle, CircleCheck } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { PlanLock } from "@/components/billing/plan-lock";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { hasFeature, lowestPlanWith } from "@/lib/billing/entitlements";
import { buildTranscript, mintCredential } from "@/lib/learn/certificate";
import { certificateSvg } from "@/lib/learn/certificate-picture";
import { TRACKS } from "@/lib/learn/curriculum";
import { ACHIEVEMENTS, certificateStatus, courseCoverage, levelFor } from "@/lib/learn/progress";
import { useEntitlements } from "@/lib/store/entitlements-store";
import { useLearnStore } from "@/lib/store/learn-store";
import { cn } from "@/lib/utils";
import { useProgress } from "./use-progress";

/** What has been done, the marks, and the certificate at the end of it. */
export function ResultsPage() {
  const progress = useProgress();
  const name = useLearnStore((s) => s.learnerName);
  const setName = useLearnStore((s) => s.setLearnerName);
  const reset = useLearnStore((s) => s.resetProgress);
  const [asking, setAsking] = React.useState(false);
  const mayCertify = hasFeature(useEntitlements(), "learnCertificates");

  const results = buildTranscript(TRACKS, progress);
  const status = certificateStatus(TRACKS, progress);
  const level = levelFor(progress.xp);
  const earned = ACHIEVEMENTS.map((a) => ({ ...a, has: a.earned({ state: progress, tracks: TRACKS, coverage: courseCoverage(TRACKS, progress), gpa: results.gpa }) }));
  const person = name.trim() || "Atlas learner";
  const credential = React.useMemo(() => mintCredential({ learner: person, tracks: TRACKS, state: progress }), [person, progress]);

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([certificateSvg({ name: person, credentialId: credential.id, gpa: results.gpa, lessons: results.lessonsTotal, issuedOn: credential.issuedOn || new Date().toISOString().slice(0, 10) })], { type: "image/svg+xml;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `atlas-certificate-${credential.id}.svg`;
    a.click();
    // Taken back at once, some browsers have not read it yet.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = () =>
    navigator.clipboard.writeText(`${credential.id}\n${credential.payload}`).then(
      () => toast("Copied"),
      () => toast("The browser did not allow copying", { tone: "error" }),
    );

  const facts: [string, React.ReactNode][] = [
    ["Lessons done", `${results.lessonsCompleted} of ${results.lessonsTotal}`],
    ["Average mark", results.gpa ? `${results.gpa.toFixed(2)} of 4, ${results.overallLetter}` : "No exercise marked yet"],
    ["Level", `${level.level}, ${level.title}`],
    ["Points", level.isMax ? progress.xp.toLocaleString() : `${progress.xp.toLocaleString()}, ${level.toNext.toLocaleString()} to the next level`],
    ["Days in a row", progress.longestStreak > progress.streak ? `${progress.streak}, ${progress.longestStreak} at best` : progress.streak],
  ];

  return (
    <Page title="Learn" narrow>
      <AppLink href="/learn" className="mb-3 inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All lessons
      </AppLink>
      <h1 className="font-display text-headline">Your results</h1>

      <dl className="mt-5 border-t border-border">
        {facts.map(([k, v]) => (
          <div key={k} className="flex min-h-11 items-center justify-between gap-4 border-b border-border">
            <dt className="text-soft">{k}</dt>
            <dd className="tnum text-right font-medium">{v}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mb-2 mt-10 text-lg font-semibold">Certificate</h2>
      <ul className="grid gap-2">
        {status.requirements.map((r) => (
          <li key={r.id} className="flex items-center gap-2.5">
            {r.met ? <CircleCheck className="size-4 shrink-0 text-chart-1" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-muted-foreground" aria-label="Not done" />}
            {r.label}
            <span className="tnum text-sm text-muted-foreground">{r.detail}</span>
          </li>
        ))}
      </ul>
      <label className="mt-5 block max-w-sm text-sm text-soft">
        Name on the certificate
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="mt-1.5" />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {mayCertify ? (
          <>
            <Button variant={status.eligible ? "primary" : "secondary"} disabled={!status.eligible} onClick={download}>
              Download the certificate
            </Button>
            {status.eligible && <Button onClick={() => void copy()}>Copy the proof</Button>}
          </>
        ) : (
          <PlanLock plan={lowestPlanWith("learnCertificates")} label="Certificate" />
        )}
      </div>
      <p className="mt-3 max-w-[65ch] text-sm text-muted-foreground">Atlas gives this certificate itself. It is not accredited. Its number is worked out from what you did, so whoever has the proof can check it.</p>

      <h2 className="mb-1 mt-10 text-lg font-semibold">By part</h2>
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-left">
          <thead className="text-sm text-muted-foreground">
            <tr className="border-b border-border">
              <th className="py-2 font-normal">Part</th>
              <th className="py-2 text-right font-normal">Lessons</th>
              <th className="py-2 text-right font-normal">Known</th>
              <th className="py-2 text-right font-normal">Mark</th>
            </tr>
          </thead>
          <tbody>
            {results.rows.map((r) => (
              <tr key={r.trackId} className="tnum border-b border-border">
                <td className="py-2.5">{r.title}</td>
                <td className="py-2.5 text-right">{r.lessons.replace("/", " of ")}</td>
                <td className="py-2.5 text-right">{r.mastery}%</td>
                <td className="py-2.5 text-right">{r.grade === "—" ? <span className="text-muted-foreground">None yet</span> : r.grade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Known counts lessons read for three fifths, and questions and exercises for one fifth each.</p>

      <h2 className="mb-2 mt-10 text-lg font-semibold">Milestones</h2>
      <ul className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
        {earned.map((a) => (
          <li key={a.id} className={cn("flex gap-2.5", !a.has && "text-muted-foreground")}>
            {a.has ? <Check className="mt-1 size-4 shrink-0 text-chart-1" aria-label="Reached" /> : <Circle className="mt-1 size-4 shrink-0" aria-label="Not yet" />}
            <span>
              {a.label}
              <span className="block text-sm text-muted-foreground">{a.description}</span>
            </span>
          </li>
        ))}
      </ul>

      <Button className="mt-10" variant="ghost" onClick={() => setAsking(true)}>
        Start the course over
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Start the course over?"
        description="Lessons done, answers, marks and points on this device are cleared. Your notes and saved lessons stay."
        confirmLabel="Start over"
        onConfirm={reset}
      />
    </Page>
  );
}
