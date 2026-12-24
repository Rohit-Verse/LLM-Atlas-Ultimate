import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../types";
import { atHandList, filesAtHand } from "./at-hand";

const said = (over: Partial<ChatMessage>): ChatMessage => ({ id: "m", role: "user", content: "", createdAt: 0, ...over });
const file = (name: string, size: number, over = {}) => ({ id: name, name, size, mime: "", kind: "xlsx" as const, ...over });

describe("the files only Python can open", () => {
  it("are those attached and made on the way to here, each once", () => {
    const files = filesAtHand([
      said({ attachments: [file("report.xlsx", 5_700), file("walk.jpg", 9, { kind: "image" }), file("broken.pdf", 9, { failed: true })] }),
      said({ role: "assistant", producedFiles: [{ path: "chart.png", size: 40_000, mime: "image/png" }] }),
      said({ role: "assistant", producedFiles: [{ path: "chart.png", size: 52_000, mime: "image/png" }] }),
    ]);
    expect(atHandList(files)).toBe("In the working directory of `run_python`, which opens and changes them:\n- report.xlsx (attached, 6 KB)\n- chart.png (made here, 51 KB)");
  });

  it("are not all named when there are many", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ path: `p${i}.png`, size: 1 }));
    expect(atHandList(many).split("\n")).toHaveLength(22);
    expect(atHandList(many)).toContain("- and 5 more");
    expect(atHandList([])).toBe("");
  });
});
