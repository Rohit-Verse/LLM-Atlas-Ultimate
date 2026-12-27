import { fireEvent, render, screen } from "@/components/test-render";
import { describe, expect, it } from "vitest";
import { UsedLine, usedLine } from "./used";

describe("what a reply went by", () => {
  it("is said in a line", () => {
    expect(usedLine({ memories: ["Lives in Pune"] })).toBe("Used 1 memory");
    expect(usedLine({ memories: ["a"], project: { id: "p", name: "Bakery", instructions: true, notes: ["b"] }, files: ["menu.md"] })).toBe("Used 2 memories, the instructions of Bakery and menu.md");
    expect(usedLine({ files: ["a", "b"], skills: ["Excel files"] })).toBe("Used 2 files and what it knows about Excel files");
  });

  it("opens into what it was, and where to change it", () => {
    render(<UsedLine used={{ memories: ["Lives in Pune"], project: { id: "p", name: "Bakery", instructions: false, notes: ["Opens at seven"] }, files: ["book.pdf, page 90"] }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Used/ }));
    for (const t of ["Lives in Pune", "Opens at seven", "book.pdf, page 90"]) expect(screen.getByText(t)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the project" }).getAttribute("href")).toBe("/projects/p");
    expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
  });
});
