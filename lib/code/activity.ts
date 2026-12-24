/** Tells the menu what the task in Code is doing, and says when it has ended unseen. */
import { projectHref, taskHref } from "@/lib/code/links";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { useCodeStore } from "@/lib/store/code-store";
import { notify, publishActivity, type Activity } from "@/lib/workbench/activity";

type Now = Pick<ReturnType<typeof useCodeStore.getState>, "running" | "project" | "sessionId" | "pendingApproval" | "pendingPlan" | "pendingQuestion" | "waiting">;

const nameOf = (s: Now): string => {
  const known = useCodeIndex.getState().projects?.find((p) => p.id === s.project?.id)?.tasks?.find((t) => t.id === s.sessionId)?.name;
  return known || s.project?.name || "A task";
};

const hrefOf = (s: Now): string => (!s.project ? "/code" : s.sessionId ? taskHref(s.project.id, s.sessionId) : projectHref(s.project.id));

export function codeActivity(s: Now, name: string): Activity[] {
  if (!s.running || !s.project) return [];
  const asks = s.pendingApproval ? "Waits for your OK" : s.pendingPlan ? "Has a plan for you to read" : s.pendingQuestion ? "Has a question for you" : null;
  return [{ id: `code:${s.project.id}:${s.sessionId ?? ""}`, title: name, note: asks ?? s.waiting?.text ?? "Working on the code", href: hrefOf(s), ...(asks && { waiting: true }) }];
}

const away = () => !/^\/code(\/|$)/.test(window.location.pathname);

let following = false;

/** Called by Code when it is opened. It goes on when Code is left. */
export function followCode(): void {
  if (following) return;
  following = true;
  const publish = (s: Now) => publishActivity("code", codeActivity(s, nameOf(s)));
  useCodeStore.subscribe((s, before) => {
    publish(s);
    if (!away()) return;
    const asks = (x: Now) => !!(x.pendingApproval || x.pendingPlan || x.pendingQuestion);
    if (before.running && !s.running) notify({ text: `“${nameOf(before)}” has finished its work`, href: hrefOf(s.project ? s : before) });
    else if (s.running && asks(s) && !asks(before)) notify({ text: `“${nameOf(s)}” is waiting for your answer`, href: hrefOf(s) });
  });
  // A task gets its name while it works.
  useCodeIndex.subscribe(() => publish(useCodeStore.getState()));
  publish(useCodeStore.getState());
}
