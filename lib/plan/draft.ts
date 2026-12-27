import { create } from "zustand";

/** What the person made of a plan before their yes. The card over the message box and the pane show the same one. */
const useDraftStore = create<{ of: string; text: string }>()(() => ({ of: "", text: "" }));

export function usePlanText(plan: string): [string, (text: string) => void] {
  const text = useDraftStore((s) => (s.of === plan ? s.text : plan));
  return [text, (t) => useDraftStore.setState({ of: plan, text: t })];
}
