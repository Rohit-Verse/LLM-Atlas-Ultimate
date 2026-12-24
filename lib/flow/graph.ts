/**
 * A flow: steps, and which step reads which.
 *
 * Pure. Where a step stands on the page follows from what it reads, so nothing
 * has to be arranged by hand; a place of its own is kept once somebody drags it.
 */

/** What a step may use besides its model. */
export type Ability = "web" | "atlas" | "python";
export const ABILITIES: { id: Ability; label: string }[] = [
  { id: "web", label: "Search the web" },
  { id: "atlas", label: "Models, prices and news" },
  { id: "python", label: "Run Python" },
];

/**
 * `question` is what the person gives. `step` is work for a model. `check`
 * reads the work of the steps before it and sends it back once if it falls short.
 */
export type StepKind = "question" | "step" | "check";

export interface FlowStep {
  id: string;
  kind: StepKind;
  title: string;
  /** The question itself, or what the model is told to do. */
  text: string;
  /** Empty for the best free model. */
  model?: string;
  can?: Ability[];
  at?: { x: number; y: number };
}

/** `[from, to]`: the second reads what the first wrote. */
export type Link = [string, string];

export interface Flow {
  steps: FlowStep[];
  links: Link[];
}

/** A flow in words, for who has to build it. Steps are in the order they can be done in. */
export function describeFlow(name: string, f: Flow): string {
  const titleOf = (id: string) => f.steps.find((s) => s.id === id)?.title ?? "";
  const steps = columns(f)
    .flat()
    .map((id) => f.steps.find((s) => s.id === id)!)
    .map((s, i) => {
      const reads = inputsOf(f, s.id).map((id) => `“${titleOf(id)}”`);
      const can = s.can?.map((c) => ABILITIES.find((a) => a.id === c)!.label.toLowerCase());
      return [
        `## ${i + 1}. ${s.title}`,
        s.kind === "question" ? "Given by the person who runs it. An example:" : s.kind === "check" ? "A model checks what it reads against this, and sends the work back once if it falls short:" : "A model is told:",
        s.text.trim() || "(nothing yet)",
        reads.length ? `Reads the result of ${reads.join(" and ")}.` : "",
        can?.length ? `May use: ${can.join(", ")}.` : "",
        s.model ? `Model: ${s.model}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
    });
  return [`# ${name}`, "Steps that do not read each other can run at the same time.", ...steps].join("\n\n");
}

export const inputsOf = (f: Flow, id: string): string[] => f.links.filter(([, to]) => to === id).map(([from]) => from);

/** Everything that depends on a step, near or far. */
export function after(f: Flow, id: string): Set<string> {
  const out = new Set<string>();
  const walk = (x: string) => {
    for (const [from, to] of f.links) {
      if (from !== x || out.has(to)) continue;
      out.add(to);
      walk(to);
    }
  };
  walk(id);
  return out;
}

/** Not to itself, not twice, not into a question, and never in a circle. */
export function canJoin(f: Flow, from: string, to: string): boolean {
  const target = f.steps.find((s) => s.id === to);
  return !!target && target.kind !== "question" && from !== to && !inputsOf(f, to).includes(from) && !after(f, to).has(from);
}

export const join = (f: Flow, from: string, to: string): Flow => (canJoin(f, from, to) ? { ...f, links: [...f.links, [from, to]] } : f);
export const part = (f: Flow, from: string, to: string): Flow => ({ ...f, links: f.links.filter(([a, b]) => a !== from || b !== to) });
export const change = (f: Flow, id: string, with_: Partial<FlowStep>): Flow => ({ ...f, steps: f.steps.map((s) => (s.id === id ? { ...s, ...with_ } : s)) });

/** Gone, and what read it reads what it read. */
export function without(f: Flow, id: string): Flow {
  const before = inputsOf(f, id);
  const next = f.links.filter(([from]) => from === id).map(([, to]) => to);
  let out: Flow = { steps: f.steps.filter((s) => s.id !== id), links: f.links.filter(([a, b]) => a !== id && b !== id) };
  for (const a of before) for (const b of next) out = join(out, a, b);
  return out;
}

/** The steps in columns: each stands after everything it reads. */
export function columns(f: Flow): string[][] {
  const at = new Map<string, number>();
  const col = (id: string, seen: string[]): number => {
    const known = at.get(id);
    if (known !== undefined) return known;
    const c = Math.max(-1, ...inputsOf(f, id).filter((x) => !seen.includes(x)).map((x) => col(x, [...seen, id]))) + 1;
    at.set(id, c);
    return c;
  };
  const out: string[][] = [];
  for (const s of f.steps) (out[col(s.id, [])] ??= []).push(s.id);
  return Array.from(out, (c) => c ?? []);
}

export const STEP_H = 58;
const PAD = 20;

export interface Layout {
  width: number;
  height: number;
  stepWidth: number;
  /** Top to bottom, for a phone. Nothing is dragged there. */
  upright: boolean;
  at: Record<string, { x: number; y: number }>;
}

/** Where each step stands in a space `width` wide. */
export function layout(f: Flow, width: number): Layout {
  const cols = columns(f);
  const most = Math.max(1, ...cols.map((c) => c.length));
  const upright = width < 640;
  const at: Layout["at"] = {};
  if (upright) {
    const stepWidth = Math.min(150, (width - PAD * 2 - (most - 1) * 10) / most);
    cols.forEach((ids, c) =>
      ids.forEach((id, i) => {
        at[id] = { x: width / 2 + (i - ids.length / 2) * (stepWidth + 10) + 5, y: PAD + c * (STEP_H + 30) };
      }),
    );
    return { width, height: PAD * 2 + cols.length * (STEP_H + 30) - 30, stepWidth, upright, at };
  }
  const n = Math.max(1, cols.length);
  const stepWidth = Math.max(136, Math.min(176, (width - PAD * 2) / n - 36));
  const stride = n > 1 ? Math.max(stepWidth + 36, Math.min(stepWidth + 90, (width - PAD * 2 - stepWidth) / (n - 1))) : 0;
  const tall = Math.max(300, PAD * 2 + most * (STEP_H + 34));
  cols.forEach((ids, c) =>
    ids.forEach((id, i) => {
      at[id] = { x: PAD + c * stride, y: tall / 2 + (i - (ids.length - 1) / 2) * Math.max(STEP_H + 34, (tall - PAD * 2) / (most + 0.5)) - STEP_H / 2 };
    }),
  );
  for (const s of f.steps) if (s.at) at[s.id] = s.at;
  const all = Object.values(at);
  return {
    width: Math.max(width, ...all.map((p) => p.x + stepWidth + PAD)),
    height: Math.max(tall, ...all.map((p) => p.y + STEP_H + PAD)),
    stepWidth,
    upright,
    at,
  };
}

/** Text from a file as a flow, or null when it is not one. */
export function readFlow(json: string): Flow | null {
  try {
    const f = JSON.parse(json) as Flow;
    if (!Array.isArray(f.steps) || !Array.isArray(f.links) || !f.steps.length) return null;
    const steps = f.steps.flatMap((s): FlowStep[] =>
      typeof s?.id === "string" && ["question", "step", "check"].includes(s.kind)
        ? [
            {
              id: s.id,
              kind: s.kind,
              title: String(s.title ?? "Step"),
              text: String(s.text ?? ""),
              model: typeof s.model === "string" ? s.model : undefined,
              can: Array.isArray(s.can) ? ABILITIES.map((a) => a.id).filter((a) => s.can!.includes(a)) : undefined,
              at: Number.isFinite(s.at?.x) && Number.isFinite(s.at?.y) ? { x: Math.max(0, s.at!.x), y: Math.max(0, s.at!.y) } : undefined,
            },
          ]
        : [],
    );
    if (steps.length !== f.steps.length || new Set(steps.map((s) => s.id)).size !== steps.length) return null;
    // One by one, so that a circle in the file cannot get in.
    return f.links.reduce<Flow>((g, l) => (Array.isArray(l) ? join(g, String(l[0]), String(l[1])) : g), { steps, links: [] });
  } catch {
    return null;
  }
}

export const EXAMPLES: { id: string; name: string; flow: Flow }[] = [
  {
    id: "choose",
    name: "Choose a model",
    flow: {
      steps: [
        { id: "ask", kind: "question", title: "Question", text: "Which model should our support bot use for a thousand questions a day, and what will it cost?" },
        { id: "find", kind: "step", title: "Models", text: "Find three models under $1 per million input tokens that suit this. Give each one's name, score and price.", can: ["atlas"] },
        { id: "needs", kind: "step", title: "Needs", text: "List, in at most five short points, what matters most in a model for this job." },
        { id: "write", kind: "step", title: "Writer", text: "Recommend one model in at most 120 words. Give its price, the reason for it, and the runner-up." },
        { id: "check", kind: "check", title: "Checker", text: "Every name and number must come from the steps before, and the question must be answered." },
      ],
      links: [["ask", "find"], ["ask", "needs"], ["find", "write"], ["needs", "write"], ["write", "check"]],
    },
  },
  {
    id: "sides",
    name: "Hear both sides",
    flow: {
      steps: [
        { id: "ask", kind: "question", title: "Question", text: "Should a team of five move to a four-day week?" },
        { id: "for", kind: "step", title: "For", text: "Make the strongest honest case for it in five short points." },
        { id: "against", kind: "step", title: "Against", text: "Make the strongest honest case against it in five short points." },
        { id: "judge", kind: "step", title: "Verdict", text: "Weigh both sides. Say what you would do and what would change your mind, in at most 150 words." },
      ],
      links: [["ask", "for"], ["ask", "against"], ["for", "judge"], ["against", "judge"]],
    },
  },
  {
    id: "news",
    name: "A short briefing",
    flow: {
      steps: [
        { id: "ask", kind: "question", title: "Subject", text: "New open models this month" },
        { id: "stories", kind: "step", title: "Stories", text: "Find the news about this. Give each story's title, date and link.", can: ["atlas"] },
        { id: "write", kind: "step", title: "Writer", text: "Write a briefing of four sentences for a busy reader. Put the link after each fact." },
        { id: "check", kind: "check", title: "Checker", text: "Each fact must be in the stories, with its link." },
        { id: "hindi", kind: "step", title: "Hindi", text: "Translate the briefing into Hindi. Keep names and links as they are." },
      ],
      links: [["ask", "stories"], ["stories", "write"], ["stories", "check"], ["write", "check"], ["check", "hindi"]],
    },
  },
];
