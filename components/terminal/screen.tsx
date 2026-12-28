"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import "@xterm/xterm/css/xterm.css";
import { tokenHex } from "@/components/code/token-color";
import type { TerminalBus } from "@/lib/terminal/bus";

/** What programs colour their words with. The terminal's own blue cannot be read on our ground. */
function inks() {
  const of = { red: "--danger", green: "--success", yellow: "--warning", blue: "--chart-3", magenta: "--chart-4", cyan: "--accent", white: "--soft-foreground" };
  return Object.fromEntries(
    Object.entries(of).flatMap(([name, token]) => {
      const bright = name === "white" ? "--foreground" : token;
      return [[name, tokenHex(token)], [`bright${name[0].toUpperCase()}${name.slice(1)}`, tokenHex(bright)]];
    }),
  );
}

function themeFor() {
  const action = tokenHex("--action");
  return {
    background: tokenHex("--code"),
    foreground: tokenHex("--foreground"),
    cursor: action,
    cursorAccent: tokenHex("--code"),
    selectionBackground: `${action}44`,
    ...inks(),
    black: tokenHex("--surface-3"),
    brightBlack: tokenHex("--muted-foreground"),
  };
}

export interface ScreenHandle {
  /** Null until it is drawn. It says so itself with `onReady`. */
  size: () => { cols: number; rows: number } | null;
  focus: () => void;
  selection: () => string;
  /** Go to where this is, from where it was found last. An empty text ends the search. */
  find: (text: string, back?: boolean) => boolean;
}

export interface TerminalScreenProps {
  bus: TerminalBus;
  label: string;
  visible: boolean;
  /** What is typed. Without it the screen only shows what the bus prints. */
  onInput?: (data: string, size: { cols: number; rows: number }) => void;
  onResize?: (cols: number, rows: number) => void;
  /** It has been drawn and knows its size. */
  onReady?: (size: { cols: number; rows: number }) => void;
  onSelection?: (any: boolean) => void;
  /** Ctrl+F in it. */
  onSearch?: () => void;
}

/**
 * One terminal screen. It is rebuilt from what its bus still holds, so closing
 * the pane loses nothing.
 */
export const TerminalScreen = React.forwardRef<ScreenHandle, TerminalScreenProps>(function TerminalScreen(props, ref) {
  const { bus, label, visible } = props;
  const types = !!props.onInput;
  const host = React.useRef<HTMLDivElement>(null);
  const term = React.useRef<import("@xterm/xterm").Terminal | null>(null);
  const fit = React.useRef<import("@xterm/addon-fit").FitAddon | null>(null);
  const search = React.useRef<import("@xterm/addon-search").SearchAddon | null>(null);
  const latest = React.useRef(props);
  latest.current = props;
  const { resolvedTheme } = useTheme();

  React.useImperativeHandle(ref, () => ({
    size: () => term.current && { cols: term.current.cols, rows: term.current.rows },
    focus: () => term.current?.focus(),
    selection: () => term.current?.getSelection() ?? "",
    find: (text, back) => {
      if (!text) {
        search.current?.clearDecorations();
        term.current?.clearSelection();
        return true;
      }
      return (back ? search.current?.findPrevious(text) : search.current?.findNext(text)) ?? false;
    },
  }));

  React.useEffect(() => {
    let gone = false;
    let cleanup = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/addon-search"), import("@xterm/addon-web-links")]);
      // The width of a letter is measured once, so the font has to be there before.
      const fontFamily = `${getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || getComputedStyle(document.body).getPropertyValue("--font-mono") || "ui-monospace"}, monospace`;
      await document.fonts?.load(`12.5px ${fontFamily}`).catch(() => {});
      if (gone || !host.current) return;
      const t = new Terminal({
        fontFamily,
        fontSize: 12.5,
        lineHeight: 1.25,
        cursorBlink: types,
        disableStdin: !types,
        ...(types ? {} : { cursorInactiveStyle: "none" as const }),
        scrollback: 5_000,
        allowProposedApi: false,
        theme: themeFor(),
      });
      const fitting = (fit.current = new FitAddon());
      search.current = new SearchAddon();
      t.loadAddon(fitting);
      t.loadAddon(search.current);
      t.loadAddon(new WebLinksAddon((e, url) => {
        e.preventDefault();
        window.open(url, "_blank", "noopener,noreferrer");
      }));
      t.open(host.current);
      term.current = t;
      const refit = () => {
        if (!host.current?.offsetParent) return;
        try {
          fitting.fit();
        } catch {
          /* not laid out yet */
        }
      };
      refit();
      t.write(bus.scrollback());
      t.attachCustomKeyEventHandler((e) => {
        if (e.type !== "keydown") return true;
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && !e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          latest.current.onSearch?.();
          return false;
        }
        // Ctrl+C copies what is selected, as everywhere else; without a selection it stops the command.
        if (ctrl && e.key.toLowerCase() === "c" && t.hasSelection()) {
          void navigator.clipboard?.writeText(t.getSelection()).catch(() => {});
          t.clearSelection();
          e.preventDefault();
          return false;
        }
        // Paste is the browser's own, and arrives as input. The keys of the panes belong to the page.
        return !(ctrl && (e.key.toLowerCase() === "v" || e.key === "`" || e.key === ";" || e.shiftKey));
      });
      const off = [
        bus.subscribe((d) => t.write(d), () => (types ? t.clear() : t.reset())),
        ...[
          t.onData((d) => latest.current.onInput?.(d, { cols: t.cols, rows: t.rows })),
          t.onResize(({ cols, rows }) => latest.current.onResize?.(cols, rows)),
          t.onSelectionChange(() => latest.current.onSelection?.(t.hasSelection())),
        ].map((d) => () => d.dispose()),
      ];
      const observer = new ResizeObserver(refit);
      observer.observe(host.current);
      cleanup = () => {
        observer.disconnect();
        off.forEach((fn) => fn());
        t.dispose();
        term.current = null;
      };
      latest.current.onReady?.({ cols: t.cols, rows: t.rows });
    })();
    return () => {
      gone = true;
      cleanup();
    };
  }, [bus, types]);

  React.useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => {
      try {
        fit.current?.fit();
      } catch {
        /* not laid out yet */
      }
      if (types) term.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [types, visible]);

  React.useEffect(() => {
    // Tokens change with the theme class; read them after it is applied.
    const id = requestAnimationFrame(() => {
      if (term.current) term.current.options.theme = themeFor();
    });
    return () => cancelAnimationFrame(id);
  }, [resolvedTheme]);

  return <div ref={host} role="group" aria-label={label} className="absolute inset-0 px-2 py-1" />;
});
