import { fireEvent, render, screen } from "@/components/test-render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "@/lib/store/settings-store";
import { ChatComposer, type ChatComposerProps } from "./composer";

vi.mock("@/lib/hooks/use-providers", () => ({ useProviders: () => ({ any: true, freeReady: true, servePaid: false, loading: false }) }));

const props = (over: Partial<ChatComposerProps> = {}): ChatComposerProps => ({
  value: "",
  onChange: vi.fn(),
  onSend: vi.fn(),
  running: false,
  onStop: vi.fn(),
  placeholder: "Ask Atlas anything",
  focusKey: "1",
  attachments: [],
  onFiles: vi.fn(),
  onRemoveAttachment: vi.fn(),
  reading: false,
  fresh: true,
  project: null,
  onProject: vi.fn(),
  skills: [],
  projects: [],
  onNewProject: vi.fn(),
  editing: false,
  onEditLast: vi.fn(),
  onCancelEdit: vi.fn(),
  onVoice: vi.fn(),
  onNew: vi.fn(),
  temporary: false,
  onTemporary: vi.fn(),
  offline: false,
  keyNeeded: null,
  ...over,
});
const show = (over: Partial<ChatComposerProps> = {}) => {
  const p = props(over);
  return { p, ...render(<ChatComposer {...p} />) };
};
const box = () => screen.getByRole("textbox", { name: "Message" });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => useSettingsStore.setState({ webSearch: true, planMode: false, agenticMode: "auto", research: false, reasoningEffort: "off" }));

describe("the message box", () => {
  it("sends on Enter, and not with nothing in it", () => {
    const { p, rerender } = show();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(p.onSend).not.toHaveBeenCalled();
    rerender(<ChatComposer {...p} value="hello" />);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(p.onSend).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(p.onSend).toHaveBeenCalledTimes(1);
  });

  it("waits for a file that is still being read, and says so", () => {
    const { p } = show({ value: "what is this?", reading: true });
    expect((screen.getByRole("button", { name: "Reading the file" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(p.onSend).not.toHaveBeenCalled();
  });

  it("shows what is switched on, and switches it off from there", () => {
    useSettingsStore.setState({ planMode: true, webSearch: false });
    show();
    press("Turn planning first off");
    expect(useSettingsStore.getState().planMode).toBe(false);
    press("Use the web again");
    expect(useSettingsStore.getState().webSearch).toBe(true);
  });

  it("offers commands after a slash", () => {
    const { p } = show({ value: "/pl" });
    fireEvent.select(box(), { target: { selectionStart: 3, selectionEnd: 3 } });
    fireEvent.click(screen.getByRole("option", { name: /\/plan/ }));
    expect(useSettingsStore.getState().planMode).toBe(true);
    expect(p.onSend).not.toHaveBeenCalled();
  });

  it("says the one thing that matters most", () => {
    const { p, rerender } = show({ keyNeeded: "model" });
    expect(screen.getByText(/needs your own key/)).toBeTruthy();
    rerender(<ChatComposer {...p} offline />);
    expect(screen.getByText(/You are offline/)).toBeTruthy();
    expect(screen.queryByText(/needs your own key/)).toBeNull();
  });

  it("leaves an edit with Esc, and starts one with the up arrow", () => {
    const { p, rerender } = show();
    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(p.onEditLast).toHaveBeenCalled();
    rerender(<ChatComposer {...p} editing value="changed" />);
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(p.onCancelEdit).toHaveBeenCalled();
  });

  it("can be stopped while it runs, and added to", () => {
    const { p, rerender } = show({ running: true });
    press("Stop");
    expect(p.onStop).toHaveBeenCalled();
    rerender(<ChatComposer {...p} value="and shorter" />);
    press("Send when it is done");
    expect(p.onSend).toHaveBeenCalled();
  });
});
