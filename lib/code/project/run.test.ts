import { describe, expect, it } from "vitest";
import { howItRuns } from "./run";

const of = (files: Record<string, string>) => howItRuns(new Map(Object.entries(files)));

describe("howItRuns", () => {
  it("opens a plain page without a server", () => {
    expect(of({ "index.html": "", "style.css": "" })).toEqual({ kind: "page", entry: "index.html" });
  });

  it("prefers an index page, then the one nearest the top", () => {
    expect(of({ "about.html": "", "site/index.html": "", "a/b/index.html": "" })).toEqual({ kind: "page", entry: "site/index.html" });
    expect(of({ "docs/a.html": "", "timer.html": "" })).toEqual({ kind: "page", entry: "timer.html" });
  });

  it("starts the dev script, installing first when there is something to install", () => {
    const pkg = (extra: object) => JSON.stringify({ scripts: { dev: "vite", start: "node server.js" }, ...extra });
    expect(of({ "package.json": pkg({ devDependencies: { vite: "7" } }), "index.html": "" })).toEqual({
      kind: "server",
      command: "npm install && npm run dev",
    });
    expect(of({ "package.json": JSON.stringify({ scripts: { start: "node server.js" } }) })).toEqual({ kind: "server", command: "npm start" });
  });

  it("still opens the page when package.json only has tests, or is half written", () => {
    expect(of({ "package.json": JSON.stringify({ scripts: { test: "node --test" } }), "index.html": "" })).toEqual({ kind: "page", entry: "index.html" });
    expect(of({ "package.json": '{"scripts": {', "index.html": "" })).toEqual({ kind: "page", entry: "index.html" });
  });

  it("says so when there is nothing to look at", () => {
    expect(of({ "main.py": "print(1)" })).toEqual({ kind: "none" });
  });
});

describe("an app in a folder", () => {
  const pkg = '{"scripts":{"dev":"vite"},"dependencies":{"vite":"6"}}';
  it("is started there", () => {
    expect(howItRuns(new Map([["web/package.json", pkg], ["web/index.html", "<div>"]]))).toEqual({ kind: "server", command: "cd web && npm install && npm run dev", dir: "web" });
  });
  it("does not stand in for the page at the top, and a name that is no plain folder starts nothing", () => {
    expect(howItRuns(new Map([["index.html", "<p>"], ["web/package.json", pkg]]))).toEqual({ kind: "page", entry: "index.html" });
    expect(howItRuns(new Map([["a; rm b/package.json", pkg]]))).toEqual({ kind: "none" });
  });
});
