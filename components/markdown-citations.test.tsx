import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Markdown } from "./markdown";

const sources = [
  { title: "Node.js releases", url: "https://nodejs.org/en/about/previous-releases", snippet: "LTS schedule" },
  { title: "endoflife.date", url: "https://endoflife.date/nodejs", snippet: "Support dates" },
];

describe("citation chips", () => {
  it("turns [n] into a chip linking its source, while it arrives and after", () => {
    for (const streaming of [false, true]) {
      const { unmount } = render(
        <TooltipProvider>
          <Markdown streaming={streaming} citations={sources}>{"Node 22 is the active LTS [1][2]. Not a source: [3]."}</Markdown>
        </TooltipProvider>,
      );
      const chip = screen.getByRole("link", { name: /Source 1: Node.js releases/ });
      expect(chip.getAttribute("href")).toBe(sources[0].url);
      expect(screen.getByRole("link", { name: /Source 2/ })).toBeTruthy();
      expect(screen.getByText(/Not a source: \[3\]/)).toBeTruthy();
      unmount();
    }
  });

  it("leaves [n] as text when the answer has no sources", () => {
    render(<Markdown>{"Item [1] stays."}</Markdown>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Item [1] stays.")).toBeTruthy();
  });
});
