"use client";

import * as React from "react";
import { Land } from "@/components/relief/land";
import type { ReliefModel } from "@/lib/relief/ground";
import { setStage, useStage, type ReliefView } from "@/lib/relief/stage";

/** Out of sight for this long, the landscape gives back what it holds of the graphics card. */
const LET_GO = 20_000;

let kept: ReliefModel[] | null = null;
async function load(): Promise<ReliefModel[]> {
  if (kept) return kept;
  const r = await fetch("/api/v1/catalog?fields=relief");
  if (!r.ok) throw new Error(`The models did not come (${r.status}).`);
  return (kept = ((await r.json()) as { models: ReliefModel[] }).models);
}

/** The landscape alone, where there is no frame to put it behind. */
export function Scenery({ view }: { view: ReliefView }) {
  const models = useModels();
  const [works, setWorks] = React.useState(true);
  return models && works ? <Land models={models} view={view} onWorks={setWorks} /> : null;
}

function useModels() {
  const [models, setModels] = React.useState<readonly ReliefModel[] | null>(null);
  React.useEffect(() => {
    let on = true;
    // Without them there is still land, only nobody's name on it.
    load().then(
      (m) => on && setModels(m),
      () => on && setModels([]),
    );
    return () => void (on = false);
  }, []);
  return models;
}

/** The one landscape behind all pages of the frame. The camera flies as the page changes. */
export default function Backdrop() {
  const { view, shown, hot, about, onHot, onPick, works } = useStage();
  const models = useModels();
  const [last, setLast] = React.useState<ReliefView>("chat");
  const [alive, setAlive] = React.useState(true);
  if (view && view !== last) setLast(view);
  if (view && !alive) setAlive(true);

  React.useEffect(() => {
    if (view) return;
    const t = setTimeout(() => setAlive(false), LET_GO);
    return () => clearTimeout(t);
  }, [view]);

  if (!models || !alive || works === false) return null;
  return <Land models={models} view={last} shown={shown} hot={hot} about={about} onHot={onHot} onPick={onPick} onWorks={(w) => setStage({ works: w })} resting={!view} />;
}
