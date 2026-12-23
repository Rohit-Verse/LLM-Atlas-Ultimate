"use client";

import * as React from "react";

const at = (key: string) => `atlas-draft:${key}`;

/**
 * What is typed in a message box, kept per conversation until it is sent, so
 * looking at another one or reloading loses nothing. This tab only.
 */
export function useDraft(key: string): [string, (v: string) => void] {
  const [text, setText] = React.useState("");
  const now = React.useRef(key);
  React.useEffect(() => {
    now.current = key;
    let held = "";
    try {
      held = sessionStorage.getItem(at(key)) ?? "";
    } catch {
      /* storage blocked: nothing was kept */
    }
    setText(held);
  }, [key]);
  const set = React.useCallback((v: string) => {
    setText(v);
    try {
      if (v) sessionStorage.setItem(at(now.current), v);
      else sessionStorage.removeItem(at(now.current));
    } catch {
      /* storage blocked: it is still on screen */
    }
  }, []);
  return [text, set];
}
