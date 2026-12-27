import { beforeEach, describe, expect, it } from "vitest";
import { groupsOf, isOpen, isShown, openPanes, place } from "./layout";
import { keyFor, layoutOf, newKey, onScreen, stacked, useWorkbench } from "./store";

const KEY = "code:p1";
const now = () => layoutOf(useWorkbench.getState(), KEY);

beforeEach(() => {
  useWorkbench.setState({ layouts: {}, share: { chat: 0.44, code: 0.42 } });
});

describe("workbench store", () => {
  it("starts every key with only the conversation, and stores nothing for it", () => {
    expect(openPanes(now())).toEqual(["thread"]);
    useWorkbench.getState().openPane(KEY, "changes");
    expect(isShown(now(), "changes")).toBe(true);
    useWorkbench.getState().closePane(KEY, "changes");
    expect(useWorkbench.getState().layouts[KEY]).toBeUndefined();
  });

  it("toggles: opens, brings a covered pane to the front, then closes it", () => {
    const { togglePane } = useWorkbench.getState();
    togglePane(KEY, "browser");
    togglePane(KEY, "changes");
    expect(isShown(now(), "browser")).toBe(false);
    togglePane(KEY, "browser");
    expect(isShown(now(), "browser")).toBe(true);
    togglePane(KEY, "browser");
    expect(isOpen(now(), "browser")).toBe(false);
    expect(isShown(now(), "changes")).toBe(true);
  });

  it("remembers how wide the conversation was left, for the next one", () => {
    const { openPane, resizeAt } = useWorkbench.getState();
    openPane(KEY, "files");
    const split = now().root;
    if (split.kind !== "split") throw new Error("expected a split");
    resizeAt(KEY, split.id, 0, 0.3);
    expect(useWorkbench.getState().share.code).toBeCloseTo(0.3);
    expect(useWorkbench.getState().share.chat).toBe(0.44);
    openPane("code:p2", "files");
    const other = place(layoutOf(useWorkbench.getState(), "code:p2")).groups[0];
    expect(other.rect.w).toBeCloseTo(0.3);
  });

  it("hands a new conversation's panes to the id it is given", () => {
    const { openPane, adopt } = useWorkbench.getState();
    openPane(newKey("chat"), "preview");
    adopt(newKey("chat"), keyFor("chat", "c1"));
    expect(isOpen(layoutOf(useWorkbench.getState(), "chat:c1"), "preview")).toBe(true);
    expect(useWorkbench.getState().layouts[newKey("chat")]).toBeUndefined();
  });

  it("keeps the forty most recent", () => {
    for (let i = 0; i < 45; i++) {
      useWorkbench.setState((s) => ({
        layouts: { ...s.layouts, [`code:x${i}`]: { layout: now(), at: i } },
      }));
    }
    useWorkbench.getState().openPane(KEY, "terminal");
    const keys = Object.keys(useWorkbench.getState().layouts);
    expect(keys).toHaveLength(40);
    expect(keys).toContain(KEY);
    expect(keys).not.toContain("code:x0");
  });

  it("stacks every open pane into one group for a narrow window", () => {
    const { openPane } = useWorkbench.getState();
    openPane(KEY, "browser");
    openPane(KEY, "terminal");
    const one = stacked(now(), "terminal");
    expect(groupsOf(one)).toHaveLength(1);
    expect(openPanes(one)).toEqual(["thread", "browser", "terminal"]);
    expect(isShown(one, "terminal")).toBe(true);
    expect(isShown(stacked(now(), null), "thread")).toBe(true);
  });

  it("brings an open pane forward in a narrow window, where the conversation covers it", () => {
    const { openPane, showPane, togglePane, setNarrow } = useWorkbench.getState();
    const seen = () => onScreen(useWorkbench.getState(), KEY);
    openPane(KEY, "side");
    setNarrow(true);
    showPane(KEY, "thread");
    expect(isShown(seen(), "side")).toBe(false);
    togglePane(KEY, "side");
    expect(isShown(seen(), "side")).toBe(true);
    togglePane(KEY, "side");
    expect(openPanes(now())).toEqual(["thread"]);
    setNarrow(false);
  });
});
