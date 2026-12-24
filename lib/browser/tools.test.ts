import { describe, expect, it, vi } from "vitest";
import type { AgentBrowser } from "./agent";
import { BROWSER_TOOLS, isBrowserTool, MOST_USES } from "./tools";

const browser = () => {
  const said = vi.fn(async () => ({ content: "ok" }));
  return { open: said, look: said, act: said, run: said, troubles: vi.fn(), close: vi.fn(), said } as unknown as AgentBrowser & { said: typeof said };
};
const use = (name: string, args: unknown, b: AgentBrowser) => {
  const t = BROWSER_TOOLS.find((x) => x.name === name)!;
  return t.run(t.schema.parse(args), b);
};

describe("the browser tools", () => {
  it("understand what they are called elsewhere", async () => {
    const b = browser();
    await use("browser_open", { url: "about.html" }, b);
    expect(b.said).toHaveBeenLastCalledWith("about.html", undefined);
    await use("browser_act", { action: "fill", target: "Item", text: 12 }, b);
    expect(b.said).toHaveBeenLastCalledWith(expect.objectContaining({ action: "type", target: "Item", text: "12" }));
    await use("browser_eval", { expression: "1 + 1" }, b);
    expect(b.said).toHaveBeenLastCalledWith("1 + 1");
  });

  it("say what is missing instead of guessing", async () => {
    const b = browser();
    expect(await use("browser_eval", {}, b)).toMatchObject({ isError: true });
    expect(b.said).not.toHaveBeenCalled();
  });

  it("end after so many uses in one turn, and begin anew in the next", async () => {
    const b = browser();
    for (let i = 0; i < MOST_USES; i++) await use("browser_look", {}, b);
    expect(await use("browser_look", {}, b)).toMatchObject({ isError: true, display: "used up" });
    expect(b.said).toHaveBeenCalledTimes(MOST_USES);
    expect(await use("browser_look", {}, browser())).toEqual({ content: "ok" });
  });

  it("are told apart by name", () => {
    expect(BROWSER_TOOLS.every((t) => isBrowserTool(t.name))).toBe(true);
    expect(isBrowserTool("web_search")).toBe(false);
  });
});
