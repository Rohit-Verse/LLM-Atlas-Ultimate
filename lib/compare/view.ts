import type { CompareRun, LaneState } from "./types";
import { withNames } from "./synthesis";

/** Something is still being done for it. `worked` is whether any tab is at it: only then does a step that has not begun mean more to come. */
export const isBusy = (run: CompareRun, worked = false): boolean =>
  (worked && Object.values(run.stages).some((s) => s.status === "pending")) ||
  run.lanes.some((l) => l.status === "streaming" || (l.status === "queued" && !l.blocked)) || Object.values(run.stages).some((s) => s.status === "running");

export const answered = (run: CompareRun): LaneState[] => run.lanes.filter((l) => l.text.trim());

/** What is being done now, in the reader's words. */
export function doing(run: CompareRun): string {
  const s = run.stages;
  if (s.synthesis.status === "running") return "Putting the answers together";
  if (s.analyse.status === "running") return "Checking the answers";
  if (run.lanes.some((l) => l.status === "streaming")) {
    const asked = run.lanes.filter((l) => !l.blocked);
    return `${asked.filter((l) => l.status === "done").length} of ${asked.length} have answered`;
  }
  if (s.evidence.status === "running") return "Looking things up";
  return answered(run).length ? "Putting the answers together" : "Reading your question";
}

export const stopped = (run: CompareRun): boolean => Object.values(run.stages).some((s) => s.note === "Stopped");

/** What a model did best at, in a few words. Nothing where there was no contest. */
export function awards(run: CompareRun, laneId: string): string {
  if (answered(run).length < 2) return "";
  const v = run.verdict;
  const won = [v?.bestOverall === laneId && "highest score", v?.bestValue === laneId && "best value", v?.fastestAcceptable === laneId && "fastest"].filter(Boolean);
  const said = won.join(", ");
  return said && said[0].toUpperCase() + said.slice(1);
}

/** The whole comparison as a text to copy or to take along. */
export function asMarkdown(run: CompareRun, nameOf: (laneId: string) => string): string {
  const s = run.synthesis;
  const say = (t: string) => withNames(t, s?.labels, nameOf);
  const list = (title: string, items?: string[]) => (items?.length ? `## ${title}\n\n${items.map((i) => `- ${say(i)}`).join("\n")}` : "");
  return [
    `# ${run.config.question}`,
    s?.answer && `## The best of all\n\n${say(s.answer)}`,
    list("They agree on", s?.agreements),
    list("They differ on", s?.divergences),
    ...answered(run).map((l) => `## ${nameOf(l.id)}\n\n${l.text.trim()}`),
    run.evidence?.sources.length && `## Sources\n\n${run.evidence.sources.map((x, i) => `${i + 1}. [${x.title}](${x.url})`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
