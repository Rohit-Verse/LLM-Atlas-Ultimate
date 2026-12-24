import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogModel } from "@/lib/catalog";
import { ModelMap } from "./model-map";

vi.mock("@/lib/hooks/use-width", () => ({ useWidth: () => 900 }));

const model = (id: string, score: number, price: number) =>
  ({
    id,
    name: id,
    license: "open",
    status: "ga",
    releaseDate: "2026-06-01",
    pricing: { inputPerM: price, outputPerM: price },
    benchmarks: [{ key: "aa-intelligence", score }],
    routes: [{ provider: "openrouter", model: id }],
  }) as unknown as CatalogModel;

function Map({ onPick }: { onPick: (id: string) => void }) {
  const [hot, setHot] = React.useState<string | null>(null);
  return <ModelMap models={[model("dear", 60, 10), model("cheap", 20, 0.1), model("middle", 40, 1)]} hot={hot} onHot={setHot} onPick={onPick} isFree={() => false} height={400} />;
}

describe("the map of models", () => {
  beforeEach(() => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
  });

  it("is gone through with the keys, from the cheapest to the dearest", () => {
    const pick = vi.fn();
    render(<Map onPick={pick} />);
    const map = screen.getByRole("group", { name: /^Map of 3 rated models/ });
    for (const [key, id] of [["Home", "cheap"], ["ArrowRight", "middle"], ["End", "dear"], ["ArrowRight", "dear"], ["ArrowLeft", "middle"]]) {
      fireEvent.keyDown(map, { key });
      fireEvent.keyDown(map, { key: "Enter" });
      expect(pick, key).toHaveBeenLastCalledWith(id);
    }
  });
});
