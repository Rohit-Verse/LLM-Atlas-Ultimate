"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import "@xterm/xterm/css/xterm.css";
import type { TerminalBus } from "@/lib/code/terminal-bus";
import { useCodeStore } from "@/lib/store/code-store";
import { tokenHex } from "@/components/code/token-color";

function themeFor() {
  return {
    background: tokenHex("--code"),
    foreground: tokenHex("--foreground"),
    cursor: tokenHex("--action"),
    cursorAccent: tokenHex("--code"),
    selectionBackground: `${tokenHex("--action")}44`,
    black: tokenHex("--surface-3"),
    brightBlack: tokenHex("--muted-foreground"),
  };
}

/**
 * One terminal screen.
 *
 * With `shell`, what the person types goes to a persistent `jsh` session, so
 * `cd`, history, Ctrl+C and running a dev server all behave as in any terminal.
 * Without it the screen only shows what a bus prints.
 *
 * The screen is rebuilt from the bus's scrollback on mount, so closing the
 * panel loses nothing.
 */
export function XtermTerminal({
  bus,
  visible,
  shell = false,
  label,
}: {
  bus: TerminalBus;
  visible: boolean;
  shell?: boolean;
  label: string;
}) {
  const host = React.useRef<HTMLDivElement>(null);
  const termRef = React.useRef<import("@xterm/xterm").Terminal | null>(null);
  const fitRef = React.useRef<import("@xterm/addon-fit").FitAddon | null>(null);
  const shellState = useCodeStore((s) => s.shellState);
  const status = useCodeStore((s) => s.status);
  const { resolvedTheme } = useTheme();

  React.useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (disposed || !host.current) return;
      const term = new Terminal({
        fontFamily: "var(--font-mono), 'JetBrains Mono', ui-monospace, monospace",
        fontSize: 12.5,
        lineHeight: 1.25,
        cursorBlink: shell,
        disableStdin: !shell,
        ...(shell ? {} : { cursorInactiveStyle: "none" as const }),
        convertEol: false,
        scrollback: 5_000,
        allowProposedApi: false,
        theme: themeFor(),
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host.current);
      termRef.current = term;
      fitRef.current = fit;
      try {
        fit.fit();
      } catch {
        /* hidden: fitted again when shown */
      }
      term.write(bus.scrollback());
      const unsubscribe = bus.subscribe(
        (d) => term.write(d),
        () => (shell ? term.clear() : term.reset()),
      );
      const input = term.onData((d) => {
        if (!shell) return;
        const st = useCodeStore.getState();
        if (st.shellState === "off" && /\r/.test(d)) {
          void st.startShell(term.cols, term.rows);
          return;
        }
        st.shellInput(d);
      });
      const resize = term.onResize(({ cols, rows }) => shell && useCodeStore.getState().shellResize(cols, rows));
      // The workspace may have become ready while the terminal was still
      // loading (a local folder connects in milliseconds); the effect below
      // only fires on a change, so start the shell from here too.
      const st = useCodeStore.getState();
      if (shell && st.status === "ready" && st.shellState === "off") {
        void st.startShell(term.cols, term.rows);
      }
      const observer = new ResizeObserver(() => {
        if (!host.current?.offsetParent) return;
        try {
          fit.fit();
        } catch {
          /* not laid out yet */
        }
      });
      observer.observe(host.current);
      cleanup = () => {
        observer.disconnect();
        input.dispose();
        resize.dispose();
        unsubscribe();
        term.dispose();
        termRef.current = null;
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [bus, shell]);

  // The shell starts once the workspace is up and the terminal has a size.
  React.useEffect(() => {
    const term = termRef.current;
    if (shell && status === "ready" && shellState === "off" && term) {
      void useCodeStore.getState().startShell(term.cols, term.rows);
    }
  }, [shell, status, shellState]);

  React.useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        /* ignore */
      }
      if (shell) termRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [shell, visible]);

  React.useEffect(() => {
    // Tokens change with the theme class; read them after it is applied.
    const id = requestAnimationFrame(() => {
      if (termRef.current) termRef.current.options.theme = themeFor();
    });
    return () => cancelAnimationFrame(id);
  }, [resolvedTheme]);

  return (
    <div className="relative h-full w-full bg-code">
      <div ref={host} className="absolute inset-0 px-2 py-1" aria-label={label} />
      {shell && (shellState === "unavailable" || shellState === "starting") && (
        <p className="pointer-events-none absolute inset-x-0 top-1/3 px-6 text-center text-sm text-muted-foreground" role="status">
          {shellState === "starting" ? "Starting Node. The first time can take a minute." : "Node could not start in this browser, so there is no terminal here."}
        </p>
      )}
    </div>
  );
}
