import { Check, Minus } from "lucide-react";
import { PLANS, planAllowsFeature, planAllowsVertical, type FeatureKey, type Vertical } from "@/lib/billing/plans";

const VERTICAL_LABELS: Record<Vertical, string> = {
  learn: "Learn",
  research: "Research",
  develop: "Develop",
  create: "Create",
  agents: "Agents",
};

const FEATURE_LABELS: Record<FeatureKey, string> = {
  cloudSync: "Sync across devices",
  learnCertificates: "Verifiable certificates",
  deepResearch: "Deep research reports",
  chatSubagents: "Parallel subagents",
  artifactsFileGen: "File generation (docs, slides, sheets)",
  taskLoop: "Code agent task loop",
  longContext: "Long-context sessions",
  priorityRouting: "Priority routing",
};

function Cell({ on }: { on: boolean }) {
  // role="img" is what makes screen readers announce an SVG's aria-label;
  // without it the comparison table reads as a grid of empty cells.
  return on ? (
    <Check role="img" className="mx-auto size-4 text-success" aria-label="Included" />
  ) : (
    <Minus role="img" className="mx-auto size-4 text-muted-foreground/50" aria-label="Not included" />
  );
}

const verticals = Object.keys(VERTICAL_LABELS) as Vertical[];
const features = Object.keys(FEATURE_LABELS) as FeatureKey[];

/** Everything the plans differ in, line by line. */
export function PlanTable() {
  return (
    <div tabIndex={0} className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">What each plan includes</caption>
        <thead className="border-b border-border-strong">
          <tr>
            <th scope="col" className="px-4 py-3 text-left font-medium">
              What you get
            </th>
            {PLANS.map((p) => (
              <th key={p.id} scope="col" className="px-4 py-3 text-center font-medium">
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {verticals.map((v) => (
            <tr key={v}>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                {VERTICAL_LABELS[v]} workspace
              </th>
              {PLANS.map((p) => (
                <td key={p.id} className="px-4 py-2.5">
                  <Cell on={planAllowsVertical(p, v)} />
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row" className="px-4 py-2.5 text-left font-normal">
              Models on Atlas&apos;s keys
            </th>
            {PLANS.map((p) => (
              <td key={p.id} className="px-4 py-2.5 text-center capitalize text-muted-foreground">
                {p.modelTiers[p.modelTiers.length - 1]}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row" className="px-4 py-2.5 text-left font-normal">
              Models per Compare run
            </th>
            {PLANS.map((p) => (
              <td key={p.id} className="px-4 py-2.5 text-center tabular-nums text-muted-foreground">
                {p.allowance.compareLanes}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row" className="px-4 py-2.5 text-left font-normal">
              Bring your own API key
            </th>
            {PLANS.map((p) => (
              <td key={p.id} className="px-4 py-2.5">
                <Cell on={p.byok} />
              </td>
            ))}
          </tr>
          {features.map((f) => (
            <tr key={f}>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                {FEATURE_LABELS[f]}
              </th>
              {PLANS.map((p) => (
                <td key={p.id} className="px-4 py-2.5">
                  <Cell on={planAllowsFeature(p, f)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
