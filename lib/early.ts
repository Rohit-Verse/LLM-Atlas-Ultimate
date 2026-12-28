"use client";

import * as React from "react";
import type { Early } from "./early-script";

/** Pressed longer ago than this, it would come as a surprise. */
const STILL_MEANT_MS = 15_000;

/** Puts text in a box as if it had been typed there. React listens only when it differs from what it last saw. */
function type(box: HTMLInputElement | HTMLTextAreaElement, value: string, caret: number | null): void {
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  box.value = "";
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(box, value);
  try {
    if (caret !== null) box.setSelectionRange(caret, caret);
  } catch {
    // Boxes for numbers and the like have no caret to set.
  }
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

function again(typed: Early["typed"]): void {
  for (const [box, was] of typed) {
    if (!box.isConnected) continue;
    if (box.type === "file") {
      if ((box as HTMLInputElement).files?.length) box.dispatchEvent(new Event("change", { bubbles: true }));
      continue;
    }
    const has = box.value;
    if (has === was.value) type(box, was.value, was.caret);
    // Something kept from the last visit was put back meanwhile. More typing since is known already.
    else if (was.value && !has.includes(was.value)) type(box, has ? `${has.replace(/\s$/, "")} ${was.value}` : was.value, null);
  }
}

function press({ on, enter, at }: NonNullable<Early["pressed"]>): void {
  if (!on.isConnected || Date.now() - at > STILL_MEANT_MS) return;
  if (!enter) return on.click();
  const unused = on.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
  if (!unused) return;
  if (on instanceof HTMLTextAreaElement) {
    const caret = on.selectionEnd;
    type(on, `${on.value.slice(0, caret)}\n${on.value.slice(caret)}`, caret + 1);
  } else (on as HTMLInputElement).form?.requestSubmit();
}

/**
 * Says that the page is awake, and does what was typed and pressed before.
 * Belongs in the outermost component that wakes together with the page, and what
 * it speaks for has `data-early` around it.
 */
export function useAwake(): void {
  React.useEffect(() => {
    // After the page has put back what was kept from the last visit.
    setTimeout(() => {
      const early = window.__early;
      if (!early?.asleep) return;
      early.asleep = false;
      again(early.typed);
      early.typed.clear();
      const { pressed } = early;
      // The words are known to the page only after this.
      if (pressed) setTimeout(() => press(pressed));
    });
  }, []);
}

/** For pages that do not wait for the list of models; those say so in `CatalogScope`. */
export function Awake(): null {
  useAwake();
  return null;
}
