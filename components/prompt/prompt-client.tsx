"use client";

import * as React from "react";
import { Copy, MoreHorizontal, Plus, Search } from "lucide-react";
import { ModelPicker } from "@/components/catalog/model-picker";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { AnswerView } from "@/components/playground/answer-view";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useGo } from "@/components/workbench/use-go";
import { defaultChatModel } from "@/lib/catalog/defaults";
import { firstPickable } from "@/lib/catalog/picker";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { ask, waiting, type Answer } from "@/lib/playground/ask";
import { extractVars, latest, render, usePromptStore, type Prompt } from "@/lib/store/prompt-store";
import { cn } from "@/lib/utils";

const FIELD = "w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-body placeholder:text-faint focus-visible:border-action focus-visible:outline-none";

/** Saved instructions with blanks. The same ones `/` offers in every message box. */
export function PromptClient() {
  const mounted = useMounted();
  const prompts = usePromptStore((s) => s.prompts);
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [find, setFind] = React.useState("");
  const [making, setMaking] = React.useState(false);
  const q = find.trim().toLowerCase();
  const list = prompts.filter((p) => !q || [p.title, ...p.tags].some((t) => t.toLowerCase().includes(q)));
  const prompt = prompts.find((p) => p.id === chosen) ?? prompts[0];

  return (
    <Page
      title="Prompts"
      heading="Prompts"
      about="Saved instructions with blanks to fill. Type / in any message box to use one."
      tools={
        <Button onClick={() => setMaking(true)}>
          <Plus /> New prompt
        </Button>
      }
    >
      {!mounted ? null : !prompt ? (
        <Empty title="No prompts yet" actions={<Button onClick={() => setMaking(true)}>New prompt</Button>}>
          Save what you type often, with blanks for what changes.
        </Empty>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-7 gap-y-5 md:grid-cols-[13.5rem_minmax(0,1fr)]">
          <nav aria-label="Prompts" className="min-w-0">
            {prompts.length > 8 && (
              <div className="relative mb-2">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a prompt" placeholder="Find a prompt" className="pl-9" />
              </div>
            )}
            <ul className="flex gap-0.5 max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 md:flex-col">
              {list.map((p) => (
                <li key={p.id} className="shrink-0">
                  <button
                    type="button"
                    aria-current={p.id === prompt.id}
                    onClick={() => setChosen(p.id)}
                    className={cn(
                      "min-h-9 w-full truncate rounded-lg px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                      p.id === prompt.id ? "bg-surface-2 font-medium" : "text-soft hover:bg-surface-2",
                    )}
                  >
                    {p.title}
                  </button>
                </li>
              ))}
            </ul>
            {!list.length && <p className="px-2.5 text-sm text-muted-foreground">None is called that.</p>}
          </nav>
          <One key={prompt.id} prompt={prompt} onOpen={setChosen} />
        </div>
      )}
      <NewPrompt open={making} onOpenChange={setMaking} onMade={setChosen} />
    </Page>
  );
}

function One({ prompt, onOpen }: { prompt: Prompt; onOpen: (id: string | null) => void }) {
  const { saveVersion, updateMeta, remove, duplicate } = usePromptStore.getState();
  const { startNew, go } = useGo();
  const now = latest(prompt);
  const [body, setBody] = React.useState(now.body);
  const [editing, setEditing] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [fills, setFills] = React.useState<Record<string, string>>({});
  const [leaving, setLeaving] = React.useState(false);
  const blanks = extractVars(body);
  const text = render(body, fills);

  const save = () => {
    saveVersion(prompt.id, body, note.trim());
    setNote("");
    setEditing(false);
    toast(`Saved as version ${now.v + 1}`);
  };
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => toast("Copied"),
      () => toast("The browser did not allow copying", { tone: "error" }),
    );

  return (
    <section aria-label={prompt.title} className="min-w-0">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="min-w-0 truncate text-lg font-semibold">{prompt.title}</h2>
        <span className="shrink-0 text-sm text-muted-foreground">Version {now.v}</span>
        <span className="flex-1" />
        <IconButton label="Copy with the blanks filled" onClick={() => void copy()}>
          <Copy />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => go(`/playground?prompt=${encodeURIComponent(text)}`)}>Open in Playground</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen(duplicate(prompt.id))}>Make a copy</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setLeaving(true)}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {blanks.length > 0 && !editing && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          {blanks.map((b) => (
            <label key={b} className="text-sm text-soft">
              {b}
              <Input value={fills[b] ?? ""} onChange={(e) => setFills({ ...fills, [b]: e.target.value })} className="mt-1" />
            </label>
          ))}
        </div>
      )}

      {editing ? (
        <div className="grid gap-3">
          <label className="text-sm text-soft">
            Name
            <Input value={prompt.title} onChange={(e) => updateMeta(prompt.id, { title: e.target.value })} className="mt-1" />
          </label>
          <label className="text-sm text-soft">
            Wording. {"{{name}}"} makes a blank.
            <textarea autoFocus value={body} onChange={(e) => setBody(e.target.value)} rows={8} className={cn(FIELD, "mt-1 text-foreground")} />
          </label>
          <label className="text-sm text-soft">
            What changed, if you want to remember it
            <Input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1" />
          </label>
          <div className="flex gap-2">
            <Button variant="primary" disabled={body === now.body || !body.trim()} onClick={save}>
              Save as version {now.v + 1}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setBody(now.body);
                setEditing(false);
              }}
            >
              {body === now.body ? "Done" : "Cancel"}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="whitespace-pre-wrap break-words rounded-xl border border-border bg-surface px-5 py-4 text-body leading-relaxed">{filled(body, fills)}</div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => startNew("chat", undefined, { draft: text })}>
              Use in Chat
            </Button>
            <Button onClick={() => startNew("code", undefined, { draft: text })}>Use in Code</Button>
            <Button variant="ghost" onClick={() => setEditing(true)}>
              Edit the wording
            </Button>
          </div>
          {body !== now.body && (
            <p className="mt-3 text-sm text-muted-foreground">
              This is an earlier version.{" "}
              <button type="button" className="text-foreground underline underline-offset-4" onClick={save}>
                Use it again
              </button>
            </p>
          )}
          <TryIt text={text} />
        </>
      )}

      {prompt.versions.length > 1 && (
        <section className="mt-9">
          <h3 className="mb-1.5 text-body font-semibold">Versions</h3>
          <ul className="border-t border-border">
            {[...prompt.versions].reverse().map((v) => (
              <li key={v.v} className="border-b border-border">
                <button
                  type="button"
                  aria-pressed={v.body === body}
                  onClick={() => setBody(v.body)}
                  className="-mx-2.5 flex min-h-11 w-[calc(100%+1.25rem)] items-center gap-4 rounded-lg px-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <span className={cn("tnum w-20 shrink-0", v.body === body && "font-medium")}>Version {v.v}</span>
                  <span className="min-w-0 flex-1 truncate text-soft">{v.note}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">{new Date(v.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={`Delete “${prompt.title}”?`}
        description="All its versions go with it."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          onOpen(null);
          remove(prompt.id);
        }}
      />
    </section>
  );
}

/** The wording with what is in each blank, or its name while there is nothing in it. */
function filled(body: string, fills: Record<string, string>): React.ReactNode {
  return body.split(/(\{\{\s*\w+\s*\}\})/g).map((part, i) => {
    const name = /^\{\{\s*(\w+)\s*\}\}$/.exec(part)?.[1];
    if (!name) return part;
    return (
      <mark key={i} className={cn("rounded bg-chart-1/20 px-1 py-px text-inherit", !fills[name] && "text-muted-foreground")}>
        {fills[name] || name}
      </mark>
    );
  });
}

/** What a model makes of it, before it is used anywhere. */
function TryIt({ text }: { text: string }) {
  const env = useRouteEnv();
  const headers = useUserKeyHeaders();
  const { startNew } = useGo();
  const [picked, setPicked] = React.useState("");
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);
  const model = picked || firstPickable(env, [defaultChatModel()]) || defaultChatModel();
  const live = answer?.status === "running";

  const run = () => {
    const ctrl = (abort.current = new AbortController());
    setAnswer(waiting(model));
    void ask(model, { modelId: model, messages: [{ role: "user", content: text }] }, { headers, signal: ctrl.signal, onChange: (a) => ctrl === abort.current && setAnswer(a) });
  };

  return (
    <section className="mt-8 border-t border-border pt-4" aria-label="Try it">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!model || !text.trim()} onClick={() => (live ? abort.current?.abort() : run())}>
          {live ? "Stop" : answer ? "Try it again" : "Try it here"}
        </Button>
        <ModelPicker value={model} onChange={setPicked} quiet disabled={live} />
      </div>
      {answer && (
        <div className="mt-4">
          <AnswerView answer={answer} onChat={() => startNew("chat", undefined, { draft: text })} />
        </div>
      )}
    </section>
  );
}

function NewPrompt({ open, onOpenChange, onMade }: { open: boolean; onOpenChange: (v: boolean) => void; onMade: (id: string) => void }) {
  const add = usePromptStore((s) => s.add);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const make = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    const id = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "prompt"}-${Date.now().toString(36)}`;
    add({ id, title: title.trim(), tags: [], body });
    onMade(id);
    onOpenChange(false);
    setTitle("");
    setBody("");
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New prompt</DialogTitle>
          <DialogDescription>Write {"{{name}}"} where something changes each time.</DialogDescription>
        </DialogHeader>
        <form onSubmit={make} className="grid gap-4">
          <label className="text-sm text-soft">
            Name
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly summary" className="mt-1" />
          </label>
          <label className="text-sm text-soft">
            Wording
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={6} placeholder={"Sum up {{text}} in three sentences."} className={cn(FIELD, "mt-1 text-foreground")} />
          </label>
          <Button type="submit" variant="primary" className="justify-self-end" disabled={!title.trim() || !body.trim()}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
