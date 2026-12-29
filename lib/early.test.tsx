import * as React from "react";
import { act } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAwake } from "./early";
import { EARLY_SCRIPT } from "./early-script";

const done = vi.fn();
let root: Root | undefined;

function Page({ kept = "" }: { kept?: string }) {
  const [text, setText] = React.useState("");
  const [note, setNote] = React.useState("");
  React.useEffect(() => setText(kept), [kept]);
  useAwake();
  return (
    <div data-early>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          done(`sent ${text}`);
        }}
      />
      <input value={note} onChange={(e) => setNote(e.target.value)} />
      <button type="button" disabled={false} onClick={() => done(`pressed with ${text}|${note}`)}>
        <span>Send</span>
      </button>
      <a href="#elsewhere" onClick={() => done("link")}>Elsewhere</a>
    </div>
  );
}

const $ = <T extends HTMLElement>(what: string) => document.querySelector<T>(what)!;
function type(what: string, value: string) {
  const box = $<HTMLTextAreaElement>(what);
  box.value = value;
  box.dispatchEvent(new Event("input", { bubbles: true }));
}
const enter = (what: string) => {
  const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  $(what).dispatchEvent(e);
  return e;
};
/** Not inside `act`: it holds back what React does after an event, and a browser does not. */
async function settle() {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  g.IS_REACT_ACT_ENVIRONMENT = false;
  await vi.waitFor(() => expect(window.__early!.asleep).toBe(false), 5_000);
  // The press comes one step after the words. Timers run in the order they were set.
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 5));
  g.IS_REACT_ACT_ENVIRONMENT = true;
}

function arrive(kept?: string) {
  document.body.innerHTML = `<div id="page">${renderToString(<Page kept={kept} />)}</div>`;
}
async function wake(kept?: string) {
  await act(async () => void (root = hydrateRoot($("#page"), <Page kept={kept} />)));
  await settle();
}

beforeEach(() => {
  done.mockReset();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  new Function(EARLY_SCRIPT)();
});
afterEach(async () => {
  if (window.__early) window.__early.asleep = false;
  await act(async () => root?.unmount());
  root = undefined;
});

describe("what is done before the page is awake", () => {
  it("keeps the words, in every box", async () => {
    arrive();
    type("textarea", "Hello hills");
    type("input", "a note");
    await wake();
    $("button").click();
    expect(done.mock.calls).toEqual([["pressed with Hello hills|a note"]]);
  });

  it("puts them after what was kept from the last visit", async () => {
    arrive("A start");
    type("textarea", "and more");
    await wake("A start");
    expect($<HTMLTextAreaElement>("textarea").value).toBe("A start and more");
  });

  it("presses the button once the words are known", async () => {
    arrive();
    type("textarea", "Hello hills");
    $("button span").click();
    await wake();
    expect(done.mock.calls).toEqual([["pressed with Hello hills|"]]);
  });

  it("sends with Enter, without a new line in the text", async () => {
    arrive();
    type("textarea", "Hello hills");
    expect(enter("textarea").defaultPrevented).toBe(true);
    await wake();
    expect(done.mock.calls).toEqual([["sent Hello hills"]]);
  });

  it("does not press when typing went on after it", async () => {
    arrive();
    type("textarea", "Hello");
    enter("textarea");
    type("textarea", "Hello hills");
    await wake();
    expect(done).not.toHaveBeenCalled();
    expect($<HTMLTextAreaElement>("textarea").value).toBe("Hello hills");
  });

  it("does not press what was pressed long ago", async () => {
    arrive();
    $("button").click();
    window.__early!.pressed!.at -= 20_000;
    await wake();
    expect(done).not.toHaveBeenCalled();
  });

  it("sends the words when Enter comes just as the page wakes", async () => {
    arrive();
    type("textarea", "Hello hills");
    // Awake, but the words are not handed over yet: React would send an empty box.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await act(async () => void (root = hydrateRoot($("#page"), <Page />)));
    expect(window.__early!.asleep).toBe(true);
    enter("textarea");
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    g.IS_REACT_ACT_ENVIRONMENT = false;
    await vi.runAllTimersAsync();
    g.IS_REACT_ACT_ENVIRONMENT = true;
    vi.useRealTimers();
    expect(done.mock.calls).toEqual([["sent Hello hills"]]);
  });

  it("leaves links to the browser, and a page that is awake to React", async () => {
    arrive();
    $("a").click();
    await wake();
    expect(done).not.toHaveBeenCalled();
    $("button").click();
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("keeps a link from React as long as the page is only half awake", async () => {
    arrive();
    await wake();
    // React is there now, and Next with it, but not all it needs.
    window.__early!.asleep = true;
    const press = new MouseEvent("click", { bubbles: true, cancelable: true });
    $("a").dispatchEvent(press);
    expect(done).not.toHaveBeenCalled();
    expect(press.defaultPrevented).toBe(false);
    window.__early!.asleep = false;
    $("a").click();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("does nothing outside the part that says when it is awake", () => {
    document.body.innerHTML = "<main><form><input></form></main>";
    expect(enter("input").defaultPrevented).toBe(false);
    type("input", "x");
    expect(window.__early!.typed.size).toBe(0);
  });
});
