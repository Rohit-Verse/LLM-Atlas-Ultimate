"use client";

/** Three quiet lines under a new chat: a model that just came out, work to go back to, a story. */

import * as React from "react";
import { AppLink } from "@/components/nav/app-link";
import { newModels } from "@/lib/catalog";
import { modelHref } from "@/lib/catalog/links";
import { taskHref } from "@/lib/code/links";
import { rankOf } from "@/lib/catalog/ranking";
import { primeNewsCorpus } from "@/lib/news/client-corpus";
import type { NewsArticle } from "@/lib/news/types";
import { allTasks, useCodeIndex } from "@/lib/store/code-index-store";

const DAY = 86_400_000;

export default function Today() {
  const story = useStory();
  const projects = useCodeIndex((s) => s.projects);
  React.useEffect(() => void useCodeIndex.getState().load(), []);
  const model = React.useMemo(newest, []);
  const task = React.useMemo(() => allTasks(projects ?? []).find((t) => Date.now() - t.updatedAt < 14 * DAY), [projects]);

  const lines = [
    model && { id: "model", text: `${model.name} is new, ranked ${model.rank} of ${model.of}`, label: "See it", href: modelHref(model.id) },
    task && { id: "task", text: `You were working on “${task.name}” in Code`, label: "Open", href: taskHref(task.projectId, task.id) },
    story && { id: "story", text: story.title, label: "Read", href: `/news/${encodeURIComponent(story.id)}` },
  ].filter((l) => !!l);
  if (!lines.length) return null;

  return (
    <ul className="mx-auto mt-9 max-w-[42.5rem] divide-y divide-border border-t border-border text-left text-sm">
      {lines.map((l) => (
        <li key={l.id}>
          <AppLink
            href={l.href}
            className="group flex min-h-12 items-center gap-4 rounded-lg px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span className="min-w-0 flex-1 truncate">{l.text}</span>
            <span className="shrink-0 font-medium text-foreground underline-offset-4 group-hover:underline">{l.label}</span>
          </AppLink>
        </li>
      ))}
    </ul>
  );
}

/** The best placed of the rated models that came out this month. */
function newest() {
  return newModels(30)
    .flatMap((m) => {
      const at = rankOf(m);
      return at ? [{ id: m.id, name: m.name, ...at }] : [];
    })
    .sort((a, b) => a.rank - b.rank)[0];
}

/** What most publishers wrote about in the last two days, or else the newest story there is. */
function useStory(): NewsArticle | null {
  const [story, setStory] = React.useState<NewsArticle | null>(null);
  React.useEffect(() => {
    let current = true;
    void primeNewsCorpus().then((corpus) => {
      if (!current || !corpus) return;
      const by = new Map(corpus.articles.map((a) => [a.id, a]));
      const lead = corpus.clusters
        .filter((c) => Date.now() - Date.parse(c.latestAt) < 2 * DAY && by.has(c.leadId))
        .sort((a, b) => b.domains.length - a.domains.length || b.baseScore - a.baseScore)[0];
      setStory(by.get(lead?.leadId ?? "") ?? corpus.articles[0] ?? null);
    });
    return () => {
      current = false;
    };
  }, []);
  return story;
}
