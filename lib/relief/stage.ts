/**
 * What stands behind the page. The frame has one landscape for all its pages,
 * and a page that wants it says from where it is seen: so the camera can fly
 * from one page to the next. A page that says nothing has none.
 *
 * Every page loads this, so it is only a note that passes hands. The landscape
 * itself comes when it is first asked for.
 */

import * as React from "react";

export type ReliefView = "home" | "chat" | "code" | "compare" | "projects" | "sign" | "models" | "peak";

export interface Stage {
  view: ReliefView | null;
  /** Whose peaks stand. Null is all. */
  shown: ReadonlySet<string> | null;
  hot: string | null;
  /** The model whose peak is looked at, in the view `peak`. */
  about: string | null;
  onHot?: (id: string | null) => void;
  /** Leads to the model's page when it is left out. */
  onPick?: (id: string) => void;
  /** Null until it is known, false on a machine that cannot draw it. */
  works: boolean | null;
}

const EMPTY: Stage = { view: null, shown: null, hot: null, about: null, works: null };
let stage = EMPTY;
const listeners = new Set<() => void>();

export function setStage(change: Partial<Stage>): void {
  if ((Object.keys(change) as (keyof Stage)[]).every((k) => Object.is(stage[k], change[k]))) return;
  stage = { ...stage, ...change };
  listeners.forEach((l) => l());
}
export const getStage = () => stage;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useStage = (): Stage => React.useSyncExternalStore(subscribe, getStage, () => EMPTY);

/**
 * Puts the landscape behind the page for as long as this is on it. Null leaves
 * the page plain. Between two pages nobody asks for a moment; the landscape
 * waits for that, or it would go and come back.
 */
export function useLandscape(view: ReliefView | null, about: string | null = null): void {
  React.useEffect(() => {
    if (!view) return;
    setStage({ view, about });
    return () => {
      if (stage.view === view) setStage({ view: null, shown: null, hot: null, about: null, onHot: undefined, onPick: undefined });
    };
  }, [view, about]);
}
