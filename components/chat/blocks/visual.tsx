"use client";

/** A small thing to play with, written by the model as part of its answer. */

import * as React from "react";
import { useTheme } from "next-themes";
import { useThreadActions } from "@/components/conversation/actions";
import { useChartColors } from "@/lib/charts/palette";
import { ARTIFACT_SANDBOX } from "@/lib/chat/artifact-sandbox";
import { readVisualMessage, visualDoc } from "@/lib/chat/visual-doc";
import { useGeneration } from "@/lib/hooks/use-generation";

/**
 * Chrome now and then leaves a frame without a layout, and then it is blank for
 * good. One that has not said how tall it is by now is put up anew.
 */
const SILENT_MS = 700;
const TRIES = 3;

const titleOf = (code: string) => /<(?:title|h[1-4])[^>]*>([^<]{2,80})</i.exec(code)?.[1]?.trim() || "Drawing";

export default function AnswerVisual({ code, fallback }: { code: string; fallback: React.ReactNode }) {
  const { resolvedTheme } = useTheme();
  const c = useChartColors();
  const { fill, keep } = useThreadActions();
  const frame = React.useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = React.useState(180);
  // The colours are read once this is on the page. A frame that is sent on to
  // another document while it loads the first is how the blank ones come about.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => setReady(true), []);
  const [attempt, setAttempt] = React.useState(0);
  const heard = React.useRef(false);
  const silence = React.useRef<ReturnType<typeof setTimeout>>();
  React.useEffect(() => () => clearTimeout(silence.current), []);
  const [broke, setBroke] = React.useState<string | null>(null);
  const [source, setSource] = React.useState(false);
  const title = React.useMemo(() => titleOf(code), [code]);
  const doc = React.useMemo(
    () =>
      visualDoc(code, window.location.origin, {
        dark: resolvedTheme !== "light",
        text: c.text,
        muted: c.axis,
        line: c.border,
        surface: c.surface,
        accent: c.action,
        series: c.series,
      }),
    [code, resolvedTheme, c],
  );

  // Each document has a frame of its own: to send one on would add a step to the way back.
  const id = `${useGeneration(doc)}.${attempt}`;
  const bind = React.useCallback((el: HTMLIFrameElement | null) => {
    frame.current = el;
    if (el) heard.current = false;
  }, []);

  const ask = React.useRef(fill);
  ask.current = fill;
  React.useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = readVisualMessage(e.data);
      if (!m) return;
      if ("height" in m) {
        heard.current = true;
        setHeight(m.height);
      } else if ("broke" in m) setBroke(m.broke);
      // Only ever into the message box: code in an answer does not get to send.
      else ask.current?.(m.ask);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (source) {
    return (
      <>
        {fallback}
        <Foot items={[{ label: "Show the drawing", onClick: () => setSource(false) }]} />
      </>
    );
  }
  return (
    <section aria-label={title} className="not-prose my-3">
      <div style={{ height }} className="overflow-hidden rounded-xl border border-border bg-surface transition-[height] duration-200 ease-atlas">
        {ready && (
          <iframe
            key={id}
            ref={bind}
            title={title}
            sandbox={ARTIFACT_SANDBOX}
            srcDoc={doc}
            onLoad={() => {
              clearTimeout(silence.current);
              silence.current = setTimeout(() => !heard.current && setAttempt((n) => Math.min(n + 1, TRIES)), SILENT_MS);
            }}
            className="block w-full border-0"
            style={{ height, colorScheme: resolvedTheme === "light" ? "light" : "dark" }}
          />
        )}
      </div>
      <Foot
        note={broke ? `Something in it does not work: ${broke}` : undefined}
        items={[
          ...(broke && fill ? [{ label: "Ask for a fix", onClick: () => fill(`The drawing "${title}" does not work: ${broke}. Please fix it.`) }] : []),
          { label: "Show the code", onClick: () => setSource(true) },
          ...(keep ? [{ label: "Keep as a file", onClick: () => keep(code, title) }] : []),
        ]}
      />
    </section>
  );
}

function Foot({ note, items }: { note?: string; items: { label: string; onClick: () => void }[] }) {
  return (
    <div className="not-prose mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
      {note && <span className="min-w-0 flex-1 basis-full">{note}</span>}
      {items.map((i) => (
        <button key={i.label} type="button" onClick={i.onClick} className="min-h-7 transition-colors hover:text-foreground">
          {i.label}
        </button>
      ))}
    </div>
  );
}
