import { describe, expect, it } from "vitest";
import { clean, PAGE_PROTOCOL, readAnswer, readLook, readNews, readReport } from "./protocol";

const from = (d: object) => ({ protocol: PAGE_PROTOCOL, ...d });

describe("what a page says", () => {
  it("is heard only in the language agreed on", () => {
    expect(readNews({ kind: "ready" })).toBeNull();
    expect(readNews("ready")).toBeNull();
    expect(readNews(from({ kind: "do this" }))).toBeNull();
    expect(readNews(from({ kind: "ready" }))).toEqual({ kind: "ready" });
    expect(readAnswer(from({ kind: "answer", id: 4 }))).toBeNull();
    expect(readAnswer(from({ kind: "answer", id: "4", ok: "yes", value: 1 }))).toEqual({ id: "4", ok: false, value: 1 });
  });

  it("is cut to length and loses its control characters", () => {
    expect(clean("a\u0007b", 10)).toBe("a b");
    expect(clean("x".repeat(20), 5)).toBe("xxxxx…");
    expect(clean({}, 5)).toBe("");
    const log = readNews(from({ kind: "log", level: "error", text: "e".repeat(5_000) }));
    expect(log?.kind === "log" && log.line.text.length).toBe(601);
    expect(readNews(from({ kind: "log", level: "shout", text: "x" }))).toBeNull();
  });

  it("names a place only on its own server", () => {
    expect(readNews(from({ kind: "at", path: "/login?next=1", title: "Sign in" }))).toEqual({ kind: "at", path: "/login?next=1", title: "Sign in" });
    expect(readNews(from({ kind: "at", path: "https://elsewhere.example" }))).toBeNull();
  });

  it("keeps the fields it knows, whatever else is there", () => {
    expect(readLook({ title: "T", lines: ["a", 3, ""], faults: "none", width: "wide", height: 7.4 })).toEqual({ title: "T", lines: ["a"], faults: [], width: 0, height: 7, full: 0, at: 0 });
    expect(readLook(null)).toBeNull();
    expect(readReport({ ok: 1, said: "Pressed", changed: ["+ x"], more: 1 })).toEqual({ ok: false, said: "Pressed", changed: ["+ x"], also: [] });
    expect(readNews(from({ kind: "picked", thing: {} }))).toBeNull();
    expect(readNews(from({ kind: "picked", thing: { name: 'button "Add"', width: 40 } }))).toMatchObject({ thing: { name: 'button "Add"', width: 40, html: "" } });
  });
});
