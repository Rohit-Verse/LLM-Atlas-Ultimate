import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { CatalogModel } from "@/lib/catalog";
import { getStage } from "@/lib/relief/stage";
import { ReliefMap } from "./relief-map";

vi.mock("@/lib/hooks/use-width", () => ({ useWidth: () => 700 }));

const model = (id: string, score: number, price: number) =>
  ({
    id,
    name: id,
    provider: "Maker",
    license: "open",
    status: "ga",
    releaseDate: "2026-06-01",
    contextWindow: 1000,
    pricing: { inputPerM: price, outputPerM: price },
    benchmarks: [{ key: "aa-intelligence", score }],
    routes: [{ provider: "openrouter", model: id }],
  }) as unknown as CatalogModel;
const MODELS = [model("dear", 60, 10), model("cheap", 20, 0.1), model("middle", 40, 1), model("hidden", 30, 0.5)];
const SHOWN = new Set(["dear", "cheap", "middle"]);

function Page({ onPick, wide }: { onPick: (id: string) => void; wide: number }) {
  const [hot, setHot] = React.useState<string | null>(null);
  const page = React.useCallback((el: HTMLDivElement | null) => void (el && Object.defineProperty(el, "clientWidth", { value: wide })), [wide]);
  return (
    <div data-page-scroll ref={page}>
      <ReliefMap models={MODELS} shown={SHOWN} selected={null} hot={hot} onHot={setHot} onPick={onPick} />
    </div>
  );
}

describe("the land seen from above", () => {
  it("is gone through with the keys, past what is filtered out, and says where one is", () => {
    const pick = vi.fn();
    render(<Page onPick={pick} wide={500} />);
    const map = screen.getByRole("group", { name: /^Map of 4 rated models .* The highest is dear at 60/ });
    for (const [key, id] of [["Home", "cheap"], ["ArrowRight", "middle"], ["End", "dear"], ["ArrowRight", "dear"], ["ArrowLeft", "middle"]]) {
      fireEvent.keyDown(map, { key });
      fireEvent.keyDown(map, { key: "Enter" });
      expect(pick, key).toHaveBeenLastCalledWith(id);
    }
    expect(screen.getByText("middle").parentElement?.textContent).toBe("middle, score 40, $1.00 per million tokens");
    fireEvent.keyDown(map, { key: "Escape" });
    expect(screen.getByText(/^A higher peak/)).toBeTruthy();
  });

  it("asks the frame for the land where the list fits beside it, and gives it back", () => {
    const { unmount } = render(<Page onPick={() => {}} wide={1100} />);
    expect(getStage()).toMatchObject({ view: "models", shown: SHOWN });
    unmount();
    expect(getStage()).toMatchObject({ view: null, shown: null });
  });
});
