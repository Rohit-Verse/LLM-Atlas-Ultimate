import "fake-indexeddb/auto";
import { fireEvent, render, screen, within } from "@/components/test-render";
import { describe, expect, it, vi } from "vitest";
import { ChatFilesPane, type ChatFile } from "./files";

const texts: ChatFile[] = [
  { path: "index.html", text: "<p>Hi</p>" },
  { path: "data/sales.csv", text: "city,sold\nOslo,9\nRome,100\n" },
  { path: "app.js", text: "start()" },
];
const show = (over: Partial<React.ComponentProps<typeof ChatFilesPane>> = {}) => {
  const p = { conversationId: "c1", texts, produced: [], attached: [], onPreview: vi.fn(), open: null, onOpen: vi.fn(), ...over };
  return { p, ...render(<ChatFilesPane {...p} />) };
};

describe("the files of a chat", () => {
  it("say what they are for while there are none", () => {
    show({ texts: [] });
    expect(screen.getByText("No files yet")).toBeTruthy();
  });

  it("open where they are shown best", () => {
    const { p } = show();
    fireEvent.click(screen.getByTitle("index.html"));
    expect(p.onPreview).toHaveBeenCalledWith("index.html");
    fireEvent.click(screen.getByTitle("app.js"));
    expect(p.onPreview).toHaveBeenCalledWith("app.js");
    fireEvent.click(screen.getByTitle("data/sales.csv"));
    expect(p.onOpen).toHaveBeenCalledWith("data/sales.csv");
  });

  it("show a table as a table that sorts", () => {
    const { p } = show({ open: "data/sales.csv" });
    fireEvent.click(screen.getByRole("button", { name: "sold" }));
    expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Rome", "100"]);
    expect(screen.getByRole("button", { name: "Save as Excel" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All files" }));
    expect(p.onOpen).toHaveBeenCalledWith(null);
  });

  it("show what was attached, and what Atlas reads of it", () => {
    show({ texts: [], attached: [{ id: "a", name: "survey.pdf", kind: "pdf", mime: "application/pdf", size: 2_048, text: "[Page 1]\nHello", more: "36 more pages" }] });
    expect(screen.getByText("You attached")).toBeTruthy();
    fireEvent.click(screen.getByTitle("survey.pdf"));
    expect(screen.getByRole("dialog").textContent).toContain("The rest, 36 more pages, it opens when you ask about it.");
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Download" })).toBeTruthy();
  });

  it("say so when a file is no longer in this browser", async () => {
    show({ texts: [], produced: [{ path: "plot.png", size: 2_048, mime: "image/png" }], open: "plot.png" });
    expect(await screen.findByText("This picture is no longer stored in this browser.")).toBeTruthy();
  });
});
