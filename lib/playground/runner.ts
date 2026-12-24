/**
 * The tries of the Playground, newest first. They live here and not on the
 * page, so one can look at something else while a slow model answers.
 */

import { create } from "zustand";
import { usePlaygroundStore } from "@/lib/store/playground-store";
import { publishActivity } from "@/lib/workbench/activity";
import { ask, waiting, type Answer } from "./ask";
import { buildRequestBody } from "./export-code";
import { uuid, type PlaygroundConfig } from "./types";

export interface Try {
  id: string;
  config: PlaygroundConfig;
  answers: Answer[];
}

/** As many as one compares by scrolling. The rest is under "Earlier". */
const KEEP = 12;

interface Tries {
  tries: Try[];
  running: boolean;
  start: (config: PlaygroundConfig, headers: Record<string, string>) => Promise<void>;
  stop: () => void;
  clear: () => void;
}

let abort: AbortController | null = null;

export const useTries = create<Tries>()((set, get) => ({
  tries: [],
  running: false,

  async start(live, headers) {
    if (get().running) return;
    const config = structuredClone(live);
    const mine: Try = { id: uuid(), config, answers: config.models.map(waiting) };
    const ctrl = (abort = new AbortController());
    set((s) => ({ running: true, tries: [mine, ...s.tries].slice(0, KEEP) }));
    let left = config.models.length;
    const say = () => publishActivity("playground", left ? [{ id: "playground", title: "Playground", note: left === 1 ? "One model is answering" : `${left} models are answering`, href: "/playground" }] : []);
    say();
    await Promise.all(
      config.models.map(async (id, i) => {
        const put = (a: Answer) => set((s) => ({ tries: s.tries.map((t) => (t.id === mine.id ? { ...t, answers: t.answers.map((x, n) => (n === i ? a : x)) } : t)) }));
        const a = await ask(id, buildRequestBody(config, id), { headers, signal: ctrl.signal, onChange: put });
        left--;
        say();
        if (a.status === "stopped") return;
        await usePlaygroundStore.getState().recordRun({
          id: uuid(),
          modelId: id,
          output: a.text,
          reasoning: a.reasoning || undefined,
          toolCalls: a.toolCalls.length ? a.toolCalls : undefined,
          error: a.error,
          metrics: a.metrics,
          config,
          starred: false,
          createdAt: Date.now(),
        });
      }),
    );
    set({ running: false });
  },
  stop: () => abort?.abort(),
  clear: () => set({ tries: [] }),
}));
