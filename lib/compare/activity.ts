import type { Activity } from "@/lib/workbench/activity";

/** How far a comparison is, for the menu. Nothing once every model has answered or failed. */
export function compareActivity(lanes: readonly { status: string; blocked?: unknown }[], title?: string): Activity[] {
  if (!lanes.some((l) => l.status === "streaming" || l.status === "queued")) return [];
  // One that needs a key never answers. Counted in, this would stay short of its end for ever.
  const answering = lanes.filter((l) => !l.blocked);
  const done = answering.filter((l) => l.status === "done").length;
  return [{ id: "compare", title: title || "Comparison", note: `${done} of ${answering.length} have answered`, href: "/compare" }];
}
