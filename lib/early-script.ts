/** What was done to the page before it was awake. */
export interface Early {
  /** Until what was noted is done. All that time it is noted here and kept from React, so that nothing is done twice or out of order. */
  asleep: boolean;
  /** What each box held, and where the caret was. */
  typed: Map<HTMLInputElement | HTMLTextAreaElement, { value: string; caret: number | null }>;
  /** The last thing that was pressed. Typing after it takes it back. */
  pressed: { on: HTMLElement; enter: boolean; at: number } | null;
}

declare global {
  interface Window {
    __early?: Early;
  }
}

/**
 * A page from the server is in sight before its scripts are there. What is typed
 * or pressed in that time went nowhere. This notes it down; `lib/early.ts` does
 * it once the page is awake. Runs before anything is painted.
 *
 * Only inside `data-early`, which stands where `useAwake` is used: anywhere else
 * nobody would do it later. A link is left to the browser, which needs no script
 * for it, and kept from React: Next took a press on a page half awake, fetched
 * what was asked for and, one time in five, never showed it. Enter on a phone is
 * left alone too, where it is a new line.
 */
export const EARLY_SCRIPT = `(function(w){
var q=w.__early={asleep:true,typed:new Map(),pressed:null};
function at(e){var t=e.target;return q.asleep&&t&&t.closest&&t.closest("[data-early]")?t:null}
function press(on,enter,e){e.stopImmediatePropagation();q.pressed={on:on,enter:enter,at:Date.now()}}
function type(e){var t=at(e);if(!t||!/^(INPUT|TEXTAREA)$/.test(t.tagName)||/^(checkbox|radio)$/.test(t.type))return;e.stopImmediatePropagation();var c=null;try{c=t.selectionEnd}catch(x){}q.typed.set(t,{value:t.value,caret:c});if(t.type!=="file")q.pressed=null}
w.addEventListener("input",type,true);
w.addEventListener("change",function(e){if(e.target&&e.target.type==="file")type(e)},true);
w.addEventListener("click",function(e){var t=at(e);if(!t)return;if(t.closest("a[href]")){e.stopImmediatePropagation();return}var b=t.closest("button,[role=button],[role=tab],[role=option],[role=switch],input[type=checkbox],input[type=radio]");if(!b)return;if(b.form&&b.type==="submit")e.preventDefault();press(b,false,e)},true);
w.addEventListener("keydown",function(e){var t=at(e);if(!t||e.key!=="Enter"||e.isComposing||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey)return;var a=t.tagName==="TEXTAREA";if(!a&&t.tagName!=="INPUT")return;if(a&&w.matchMedia("(pointer: coarse)").matches)return;e.preventDefault();press(t,true,e)},true);
})(window)`;
