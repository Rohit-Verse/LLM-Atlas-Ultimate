"use client";

/** How Atlas works on code. What changes for one task is in the message box there. */

import * as React from "react";
import { Trash2 } from "lucide-react";
import { ModelPicker } from "@/components/catalog/model-picker";
import { Choice, Group, Item, List, Row, SwitchRow, TextRow } from "@/components/settings/parts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Switch } from "@/components/ui/switch";
import { useGo } from "@/components/workbench/use-go";
import { describeHook, PERMISSION_MODES, POLICY_TOOLS, type Hook, type PolicyDecision } from "@/lib/code/engine/permissions";
import { projectHref } from "@/lib/code/links";
import { BUILTIN_ROLES } from "@/lib/engine/orchestrator";
import { useCodeStore } from "@/lib/store/code-store";
import { usePanels } from "@/lib/store/panels-store";

const MODES = PERMISSION_MODES.map((m) => ({ value: m.id, label: m.label }));
const DECISIONS: { value: PolicyDecision | "mode"; label: string }[] = [
  { value: "mode", label: "As the task says" },
  { value: "allow", label: "Allow always" },
  { value: "ask", label: "Ask every time" },
  { value: "deny", label: "Never" },
];
const SAID: Record<PolicyDecision, string> = { allow: "Allowed without asking", ask: "Asks every time", deny: "Never allowed" };

/** The agent's tools, as a person would say it. */
const TOOL: Record<string, string> = {
  read_file: "Read files",
  glob: "Find files by name",
  grep: "Search in files",
  write_file: "Write files",
  edit_file: "Change files",
  multi_edit: "Change several places in a file",
  delete_file: "Delete files",
  bash: "Run commands",
  run_python: "Run Python",
  task: "Start helpers",
  web_search: "Search the web",
  web_fetch: "Read web pages",
  browser_open: "Open the project's pages",
  browser_act: "Press and type on them",
  browser_eval: "Run code in them",
};

const SELECT = "h-8 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

export function CodeSection() {
  const mode = useCodeStore((s) => s.mode);
  const setMode = useCodeStore((s) => s.setMode);
  const verify = useCodeStore((s) => s.verify);
  const setVerify = useCodeStore((s) => s.setVerify);
  const review = useCodeStore((s) => s.review);
  const setReview = useCodeStore((s) => s.setReview);
  const reviewer = useCodeStore((s) => s.reviewerModelId);
  const setReviewer = useCodeStore((s) => s.setReviewerModelId);
  const policy = useCodeStore((s) => s.toolPolicy);
  const decide = useCodeStore((s) => s.setToolDecision);
  const ceiling = useCodeStore((s) => s.costCeilingUsd);
  const setCeiling = useCodeStore((s) => s.setCostCeiling);
  const commands = Object.entries(policy).filter(([k]) => k.startsWith("bash("));

  return (
    <>
      <Row label="How freely Atlas works" note={PERMISSION_MODES.find((m) => m.id === mode)?.hint} stacked>
        <Choice label="How freely Atlas works" value={mode} options={MODES} onChange={setMode} />
      </Row>

      <Group title="Before it says done">
        <SwitchRow label="Run the project's own checks" note="Its tests, types and build. What fails goes back to be mended, twice at most." on={verify} onChange={() => setVerify(!verify)} />
        <SwitchRow label="Have the changes read over" note="By a reviewer that starts afresh and changes nothing." on={review} onChange={() => setReview(!review)} />
        {review && (
          <Row label="Who reads them over" note={reviewer ? undefined : "The same model. Another one notices other mistakes."}>
            <span className="flex items-center gap-1.5">
              {reviewer && (
                <Button size="sm" variant="ghost" onClick={() => setReviewer("")}>
                  The same model
                </Button>
              )}
              <ModelPicker value={reviewer} onChange={setReviewer} require={{ tools: true }} align="end" className="max-w-[13rem]" />
            </span>
          </Row>
        )}
        <Row label="Stop at" note="What one task may cost on your own keys, helpers and reviewer included. Empty is no limit.">
          <span className="flex items-center gap-1.5 text-sm">
            $
            <input
              type="number"
              min={0}
              step={0.05}
              aria-label="Most a task may cost, in dollars"
              value={ceiling || ""}
              onChange={(e) => setCeiling(Number(e.target.value) || 0)}
              className="tnum h-9 w-24 rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </span>
        </Row>
      </Group>

      <Group title="What it may do">
        <ul className="divide-y divide-border">
          {POLICY_TOOLS.map((tool) => (
            <li key={tool} className="flex items-center justify-between gap-4 py-2 text-sm">
              {TOOL[tool] ?? tool}
              <select aria-label={TOOL[tool] ?? tool} value={policy[tool] ?? "mode"} onChange={(e) => decide(tool, e.target.value === "mode" ? null : (e.target.value as PolicyDecision))} className={SELECT}>
                {DECISIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        {commands.length > 0 && (
          <List>
            {commands.map(([rule, d]) => (
              <Item key={rule} name={<code className="text-xs">{rule.endsWith(":*)") ? `${rule.slice(5, -3)} …` : rule.slice(5, -1)}</code>} note={SAID[d]}>
                <IconButton label={`Ask again about ${rule.slice(5, -1)}`} onClick={() => decide(rule, null)}>
                  <Trash2 />
                </IconButton>
              </Item>
            ))}
          </List>
        )}
        <p className="pt-2 text-xs text-muted-foreground">While it plans, Atlas changes nothing, whatever is set here.</p>
      </Group>

      <Hooks />
      <Helpers />
    </>
  );
}

const uid = () => crypto.randomUUID();

/** Rules around what the agent does: keep it from something, or run something after it. */
function Hooks() {
  const hooks = useCodeStore((s) => s.hooks);
  const setHooks = useCodeStore((s) => s.setHooks);
  const [event, setEvent] = React.useState<Hook["event"] | null>(null);
  const [match, setMatch] = React.useState("write_file|edit_file");
  const [rule, setRule] = React.useState("");
  return (
    <Group title="Your own rules">
      <p className="text-xs text-muted-foreground">Run a command each time Atlas has done something, such as npm test after every change. Or keep it from something.</p>
      <div className="mt-2 space-y-3">
        <List>
          {hooks.map((h) => (
            <Item key={h.id} name={<code className="text-xs">{describeHook(h)}</code>} dim={!h.enabled}>
              <IconButton label="Delete this rule" onClick={() => setHooks(hooks.filter((x) => x.id !== h.id))}>
                <Trash2 />
              </IconButton>
              <Switch checked={h.enabled} aria-label="Use this rule" onCheckedChange={(v) => setHooks(hooks.map((x) => (x.id === h.id ? { ...x, enabled: v } : x)))} />
            </Item>
          ))}
        </List>
        {event === null ? (
          <Button size="sm" onClick={() => setEvent("post")}>
            Add a rule
          </Button>
        ) : (
          <form
            className="rounded-lg border border-border px-4 pb-4 pt-1"
            onSubmit={(e) => {
              e.preventDefault();
              const said = rule.trim();
              setHooks([...hooks, { id: uid(), enabled: true, event, toolMatch: match.trim() || ".*", ...(event === "pre" ? { pattern: said } : { run: said }) }]);
              setRule("");
              setEvent(null);
            }}
          >
            <Row label="What should happen" stacked>
              <Choice
                label="What should happen"
                value={event}
                options={[
                  { value: "post" as const, label: "Run a command after it" },
                  { value: "pre" as const, label: "Do not let it happen" },
                ]}
                onChange={setEvent}
              />
            </Row>
            <TextRow label="For which tools" note="Their names, with | between them." value={match} onChange={setMatch} placeholder="write_file|edit_file" />
            <TextRow
              label={event === "pre" ? "When it contains" : "The command"}
              note={event === "pre" ? "A regular expression." : "Atlas sees what it prints."}
              value={rule}
              onChange={setRule}
              placeholder={event === "pre" ? "rm\\s+-rf" : "npm test"}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setEvent(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!rule.trim()}>
                Add the rule
              </Button>
            </div>
          </form>
        )}
      </div>
    </Group>
  );
}

const NEW_HELPER = `---
name: Migrator
tools: read-only
max-iterations: 8
---
You are a helper that plans database migrations. Read the schema and the
code that uses it, then report what would change and in what order.
`;
const DIR = ".atlas/agents/";

/** Those that come with Atlas, and those a project brings: files in it, so they travel with it. */
function Helpers() {
  const { go } = useGo();
  const project = useCodeStore((s) => s.project);
  const ready = useCodeStore((s) => s.status === "ready");
  const paths = useCodeStore((s) => s.paths);
  const own = paths.filter((p) => p.startsWith(DIR) && p.endsWith(".md"));
  const show = () => {
    usePanels.getState().closeSettings();
    if (project) go(projectHref(project.id));
  };
  return (
    <Group title="Helpers">
      <p className="text-xs text-muted-foreground">Atlas can give part of a task to a helper that works with a fresh mind.</p>
      <div className="mt-2 space-y-3">
        <List>
          {Object.values(BUILTIN_ROLES).map((r) => (
            <Item key={r.id} name={r.id} note={r.readonly ? "Only reads" : "Can change files"} />
          ))}
          {own.map((p) => (
            <Item key={p} name={p.slice(DIR.length, -3)} note={`From ${project?.name}`}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  show();
                  void useCodeStore.getState().openFile(p);
                }}
              >
                Open
              </Button>
            </Item>
          ))}
        </List>
        {project && ready && (
          <Button
            size="sm"
            onClick={() => {
              let name = "migrator";
              for (let i = 2; paths.includes(`${DIR}${name}.md`); i++) name = `migrator-${i}`;
              show();
              void useCodeStore.getState().createFile(`${DIR}${name}.md`, NEW_HELPER);
            }}
          >
            Add a helper to {project.name}
          </Button>
        )}
      </div>
    </Group>
  );
}
