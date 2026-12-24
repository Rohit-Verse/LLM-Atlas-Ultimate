"use client";

import { isAccessCode } from "@/lib/billing/access-notice";
import * as React from "react";
import { AppLink as Link } from "@/components/nav/app-link";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { ModelPicker } from "@/components/catalog/model-picker";
import { usePanels } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { useProviders } from "@/lib/hooks/use-providers";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { postSSE, SSEHttpError } from "@/lib/sse-client";
import { announce } from "@/lib/atlas-events";

// Model output is arbitrary markdown — tables, KaTeX, mermaid, highlighted code
// — so it needs the real renderer. Loading it on demand keeps ~280 kB of
// markdown machinery out of the lesson's initial bundle; by the time a stream
// has produced its first token the chunk has long since arrived.
const Markdown = dynamic(
  () => import("@/components/markdown").then((m) => m.Markdown),
  {
    loading: () => (
      <span className="text-muted-foreground"></span>
    ),
  },
);

interface RouterSseEvent {
  type: string;
  text?: string;
  message?: string;
  code?: string;
}

const DEFAULT_SYSTEM =
  "You are a precise, friendly LLM tutor. Be concise and concrete.";

/**
 * The "run this live" cell.
 *
 * The lesson's claim is that the concept it just described is observable, so
 * the prompt is editable — a cell that only replays a canned answer would make
 * the opposite point. It streams through the same Atlas Router every other
 * module uses, on whatever model the topbar has selected.
 */
export function LiveCell({
  prompt,
  note,
  system,
}: {
  prompt: string;
  note: string;
  system?: string;
}) {
  const providers = useProviders();
  const keyHeaders = useUserKeyHeaders();
  const setKeyModalOpen = useKeysStore((s) => s.setKeyModalOpen);
  const activeModelId = useUIStore((s) => s.activeModelId);
  const setActiveModel = useUIStore((s) => s.setActiveModel);

  const [text, setText] = React.useState(prompt);
  const [out, setOut] = React.useState("");
  const [status, setStatus] = React.useState<"idle" | "run" | "done" | "error">(
    "idle",
  );
  const [err, setErr] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  // A stream in flight when the lesson changes would keep writing into an
  // unmounted cell's state.
  React.useEffect(() => () => abortRef.current?.abort(), []);

  async function run() {
    if (!activeModelId) {
      setErr("Choose a model first, above.");
      setStatus("error");
      return;
    }
    abortRef.current?.abort();
    setStatus("run");
    setOut("");
    setErr(null);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      for await (const ev of postSSE<RouterSseEvent>(
        "/api/v1/router/chat",
        {
          modelId: activeModelId,
          messages: [
            { role: "system", content: system ?? DEFAULT_SYSTEM },
            { role: "user", content: text },
          ],
          temperature: 0.6,
        },
        ctrl.signal,
        keyHeaders,
      )) {
        if (ev.type === "delta" && ev.text) {
          setOut((o) => o + ev.text);
        } else if (ev.type === "error") {
          if (ev.code === "key_required") setKeyModalOpen(true);
          setErr(ev.message ?? "The model returned an error.");
          setStatus("error");
        }
      }
      setStatus((s) => (s === "error" ? s : "done"));
      announce("Lesson example finished streaming.");
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (e instanceof SSEHttpError) {
        if (e.code === "key_required" || (e.status === 402 && !isAccessCode(e.code))) setKeyModalOpen(true);
        setErr(e.message);
      } else {
        setErr((e as Error).message);
      }
      setStatus("error");
    } finally {
      abortRef.current = null;
    }
  }

  const dirty = text !== prompt;

  return (
    <div className="not-prose overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-2 px-4 pt-3">
        <span className="text-body font-semibold">Try it on a real model</span>
        {/* Inline rather than "select a model in the top bar": the cell used to
            name the model and refuse to run without one, while the only control
            that could fix it was in a different region of the page. It writes to
            the same global selection, so switching here follows you. */}
        <ModelPicker
          value={activeModelId}
          onChange={setActiveModel}
          disabled={status === "run"}
          align="end"
          className="ml-auto h-7 max-w-[11rem] text-xs"
          placeholder="Choose a model"
        />
      </div>

      <div className="p-4 pt-2">
        {!providers.loading && !providers.any && (
          <p className="mb-3 text-sm text-soft">
            This needs a model.{" "}
            <button type="button" className="underline underline-offset-4 hover:text-foreground" onClick={() => usePanels.getState().openSettings("keys")}>
              Add a key
            </button>
          </p>
        )}

        <label htmlFor={`live-${prompt.slice(0, 12)}`} className="sr-only">
          Prompt to run
        </label>
        <textarea
          id={`live-${prompt.slice(0, 12)}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          className="w-full resize-y rounded-lg border border-border-strong bg-background p-3 text-body outline-none transition-colors focus-visible:border-action"
        />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {status === "run" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                abortRef.current?.abort();
                setStatus("idle");
              }}
            >
              Stop
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={run}>
              Run
            </Button>
          )}
          {dirty && (
            <Button variant="ghost" size="sm" onClick={() => setText(prompt)}>
              Put it back
            </Button>
          )}
          <Link
            href={`/playground?prompt=${encodeURIComponent(text)}`}
            className="ml-auto text-sm text-muted-foreground hover:text-foreground"
          >
            Open in Playground
          </Link>
        </div>

        <p className="mt-2 text-sm text-muted-foreground">{note}</p>

        {(out || status === "run" || err) && (
          <div className="mt-3 border-t border-border pt-3 text-body">
            {err ? (
              <p className="text-danger">{err}</p>
            ) : out ? (
              <div className="prose max-w-none text-body dark:prose-invert prose-p:text-soft">
                <Markdown>{out}</Markdown>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-muted-foreground">
                <span className="size-1.5 rounded-full bg-foreground" />
                Thinking
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
