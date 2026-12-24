import { fireEvent, render, screen, within } from "@/components/test-render";
import { describe, expect, it } from "vitest";
import { Markdown } from "@/components/markdown";
import { numberIn, SortTable } from "./sort-table";

const firstColumn = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);

describe("a table the reader can sort", () => {
  const columns = [{ label: "Name" }, { label: "Score", numeric: true }];
  const row = (id: string, score: number | null) => ({ id, cells: [{ value: id }, { value: score }] });
  const heading = (name: string) => screen.getByRole("button", { name });

  it("sorts numbers from the largest, turns round, then goes back", () => {
    render(<SortTable columns={columns} rows={[row("b", 9), row("a", 100), row("c", null)]} />);
    expect(firstColumn()).toEqual(["b", "a", "c"]);
    fireEvent.click(heading("Score"));
    expect(firstColumn()).toEqual(["a", "b", "c"]);
    expect(screen.getByRole("columnheader", { name: "Score" }).getAttribute("aria-sort")).toBe("descending");
    fireEvent.click(heading("Score"));
    // What has no number stays last, whichever way.
    expect(firstColumn()).toEqual(["b", "a", "c"]);
    fireEvent.click(heading("Score"));
    expect(screen.getByRole("columnheader", { name: "Score" }).getAttribute("aria-sort")).toBe("none");
  });

  it("sorts words from A", () => {
    render(<SortTable columns={columns} rows={[row("b", 1), row("a", 2)]} />);
    fireEvent.click(heading("Name"));
    expect(firstColumn()).toEqual(["a", "b"]);
  });

  it("does the same for a table in an answer", () => {
    render(<Markdown>{"| Model | Price |\n|---|---|\n| One | $9.50 |\n| Two | $10 |\n| Three | n/a |"}</Markdown>);
    fireEvent.click(heading("Price"));
    expect(firstColumn()).toEqual(["Two", "One", "Three"]);
  });
});

describe("the number in a cell", () => {
  it("is read with its sign, its unit and its commas", () => {
    expect(["$0.60 per million", "200K", "1,250", "-3.5%", "~2M tokens", "€12"].map(numberIn)).toEqual([0.6, 200_000, 1_250, -3.5, 2_000_000, 12]);
  });
  it("is nothing where the cell is a name, a date or a version", () => {
    expect(["GPT-5", "2026-01-02", "3.5.1", "12:30", "", "n/a"].map(numberIn)).toEqual([null, null, null, null, null, null]);
  });
});
