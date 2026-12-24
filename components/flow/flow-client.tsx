"use client";

import * as React from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Canvas } from "@/components/flow/canvas";
import { StepOutput, StepSettings } from "@/components/flow/step-panel";
import { Page } from "@/components/page/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { textFile } from "@/lib/chat/carry";
import { change, describeFlow, EXAMPLES, join, part, readFlow, without, type StepKind } from "@/lib/flow/graph";
import { useFlow } from "@/lib/flow/store";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";

const NEW: Record<StepKind, { title: string; text: string; hint: string }> = {
  step: { title: "New step", text: "", hint: "A model does something" },
  check: { title: "Checker", text: "The work must answer what was asked, and be correct.", hint: "Sends the work back once if it falls short" },
  question: { title: "Question", text: "", hint: "Something you give it" },
};

export function FlowClient() {
  const mounted = useMounted();
  const { name, flow, results, running, saved, edit, open, save, drop, start, stop } = useFlow();
  const headers = useUserKeyHeaders();
  const { startNew } = useGo();
  const [picked, setPicked] = React.useState<string | null>(null);
  const file = React.useRef<HTMLInputElement>(null);

  // What a flow is run for is what its last step makes.
  const ends = flow.steps.filter((s) => !flow.links.some(([from]) => from === s.id));
  // While it runs one watches the work, unless one has chosen a step to look at.
  const busy = running ? flow.steps.find((s) => results[s.id]?.status === "running") : undefined;
  const step = flow.steps.find((s) => s.id === picked) ?? busy ?? ends.at(-1) ?? flow.steps[0];
  const moved = flow.steps.some((s) => s.at);

  useSurfaceContext({
    moduleId: "flow",
    summary: `the flow "${name}": ${flow.steps.map((s) => `${s.title} (${s.kind}, reads ${flow.links.filter(([, to]) => to === s.id).map(([from]) => flow.steps.find((x) => x.id === from)?.title).join(" and ") || "nothing"})`).join("; ")}`,
  });

  const add = (kind: StepKind) => {
    const id = `s${Date.now().toString(36)}`;
    edit((f) => {
      const grown = { ...f, steps: [...f.steps, { id, kind, title: NEW[kind].title, text: NEW[kind].text }] };
      // After the chosen one: that is the step one was looking at.
      return kind === "question" || !step ? grown : join(grown, step.id, id);
    });
    setPicked(id);
  };
  const toFile = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(flow, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "flow"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    const read = readFlow(await f.text());
    if (!read) return toast("That file is not a flow", { tone: "error" });
    open(f.name.replace(/\.json$/i, ""), read);
    setPicked(null);
  };
  const choose = (title: string, f: typeof flow) => {
    open(title, f);
    setPicked(null);
  };

  return (
    <Page
      title="Flow"
      heading="Flow"
      about="Join steps together. Each one runs for real, and steps that do not depend on each other run at the same time."
      bar={
        mounted && (
          <>
            <SaveAs name={name} onSave={save} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" disabled={running}>
                  Open <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                {saved.length > 0 && (
                  <>
                    <DropdownMenuLabel>Yours</DropdownMenuLabel>
                    {saved.map((s) => (
                      <DropdownMenuItem key={s.id} onSelect={() => choose(s.name, s.flow)}>
                        <span className="min-w-0 flex-1 truncate">{s.name}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuLabel>Examples</DropdownMenuLabel>
                {EXAMPLES.map((e) => (
                  <DropdownMenuItem key={e.id} onSelect={() => choose(e.name, e.flow)}>
                    {e.name}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => choose("New flow", { steps: [{ id: "ask", kind: "question", title: "Question", text: "" }], links: [] })}>An empty one</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => file.current?.click()}>From a file</DropdownMenuItem>
                <DropdownMenuItem onSelect={toFile}>Save this one to a file</DropdownMenuItem>
                {saved.some((s) => s.name === name) && <DropdownMenuItem onSelect={() => drop(saved.find((s) => s.name === name)!.id)}>Delete “{name}” from yours</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )
      }
      tools={
        <Button variant={running ? "secondary" : "primary"} disabled={!mounted || flow.steps.every((s) => s.kind === "question")} onClick={() => {
            if (running) return stop();
            setPicked(null);
            void start(headers);
          }}>
          {running ? "Stop" : "Run"}
        </Button>
      }
    >
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label="A flow from a file"
        onChange={(e) => {
          void fromFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {mounted && step && (
        <>
          <Canvas
            flow={flow}
            results={results}
            chosen={step.id}
            locked={running}
            onChoose={setPicked}
            onMove={(id, at) => edit((f) => change(f, id, { at }))}
            onJoin={(from, to) => edit((f) => join(f, from, to))}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" disabled={running}>
                  <Plus /> Add a step
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                {(["step", "check", "question"] as const).map((k) => (
                  <DropdownMenuItem key={k} onSelect={() => add(k)}>
                    <span>
                      <span className="block">{k === "step" ? "Step" : k === "check" ? "Check" : "Question"}</span>
                      <span className="block text-xs text-muted-foreground">{NEW[k].hint}</span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {moved && (
              <Button size="sm" variant="ghost" disabled={running} onClick={() => edit((f) => ({ ...f, steps: f.steps.map((s) => ({ ...s, at: undefined })) }))}>
                Tidy up
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              disabled={flow.steps.every((s) => s.kind === "question")}
              onClick={() => startNew("code", undefined, { files: [textFile(name, describeFlow(name, flow))], draft: "Build this flow as a small program I can run myself. Ask me which language if it matters." })}
            >
              Build it in Code
            </Button>
          </div>
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 border-t border-border pt-6 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <StepOutput
              step={step}
              result={results[step.id]}
              locked={running}
              onAgain={() => {
                setPicked(null);
                void start(headers, step.id);
              }}
              onChat={(text) => startNew("chat", undefined, { files: [textFile(`${name}, ${step.title}`, text)] })}
            />
            <StepSettings
              key={step.id}
              flow={flow}
              step={step}
              locked={running}
              onChange={(w) => edit((f) => change(f, step.id, w))}
              onJoin={(from) => edit((f) => join(f, from, step.id))}
              onPart={(from) => edit((f) => part(f, from, step.id))}
              onRemove={() => {
                edit((f) => without(f, step.id));
                setPicked(null);
              }}
            />
          </div>
        </>
      )}
    </Page>
  );
}

function SaveAs({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState(name);
  React.useEffect(() => {
    if (open) setText(name);
  }, [open, name]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          Save
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onSave(text.trim());
            setOpen(false);
            toast("Saved. It is under Open.");
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} aria-label="Name of the flow" />
          <Button type="submit" disabled={!text.trim()}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
