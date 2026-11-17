import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Composer } from "./composer";

type Props = React.ComponentProps<typeof Composer>;

function setup(over: Partial<Props> = {}) {
  const noop = () => {};
  const props: Props = {
    input: "",
    setInput: vi.fn(),
    pending: [],
    parsing: false,
    streaming: false,
    webSearch: false,
    memory: true,
    reasoningEffort: "off",
    onReasoningChange: noop,
    incognito: false,
    skills: true,
    skillCount: 0,
    connectorCount: 0,
    research: false,
    github: false,
    planMode: false,
    agenticMode: "auto",
    onAgenticModeChange: noop,
    codeExecution: false,
    onToggleCodeExecution: noop,
    atlasTools: true,
    onToggleAtlasTools: noop,
    onOpenGithub: noop,
    onToggleGithub: noop,
    onTogglePlanMode: noop,
    onOpenConnectors: noop,
    onToggleWeb: noop,
    onToggleMemory: noop,
    onToggleIncognito: noop,
    onToggleSkills: noop,
    onOpenSkills: noop,
    onOpenProjects: noop,
    hasProject: false,
    onRemoveAttachment: noop,
    onPickFiles: noop,
    onFiles: noop,
    onSend: vi.fn(),
    onStop: vi.fn(),
    onModeChange: vi.fn(),
    ...over,
  } as Props;
  render(
    <TooltipProvider>
      <Composer {...props} />
    </TooltipProvider>,
  );
  return { props, box: screen.getByPlaceholderText(/Message Atlas/) };
}

describe("Composer", () => {
  it("sends on Enter, and not on Shift+Enter", () => {
    const { props, box } = setup({ input: "hello" });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(props.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(props.onSend).toHaveBeenCalledTimes(1);
  });

  it("brings back the last message on ↑ in an empty box, and cancels on Esc", () => {
    const onEditLast = vi.fn();
    const onCancelEdit = vi.fn();
    const first = setup({ onEditLast });
    fireEvent.keyDown(first.box, { key: "ArrowUp" });
    expect(onEditLast).toHaveBeenCalled();
    first.box.remove();
    document.body.innerHTML = "";

    const { box } = setup({ input: "fixed text", editingLast: true, onCancelEdit });
    expect(screen.getByText(/Editing your last message/)).toBeTruthy();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onCancelEdit).toHaveBeenCalled();
  });

  it("does not hijack ↑ while there is text to move through", () => {
    const onEditLast = vi.fn();
    const { box } = setup({ input: "line one", onEditLast });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(onEditLast).not.toHaveBeenCalled();
  });

  it("shows the mode, and Stop instead of Send while a reply streams", () => {
    setup({ agenticMode: "always", streaming: true });
    expect(screen.getByRole("button", { name: /Mode: Build/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
  });

  it("names Research as the mode when it is on", () => {
    setup({ research: true, researchAvailable: true });
    expect(screen.getByRole("button", { name: /Mode: Research/ })).toBeTruthy();
  });
});
