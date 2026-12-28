import { describe, expect, it, vi } from "vitest";
import type { AgentBrowser } from "@/lib/browser/agent";
import { verifyArtifactInBrowser } from "@/lib/chat/artifact-verify-browser";
import { hasSomethingToSee, sourceOf, tryPage, type ProjectPorts } from "./browser";

vi.mock("@/lib/chat/artifact-verify-browser", () => ({ verifyArtifactInBrowser: vi.fn() }));

const signal = new AbortController().signal;
const VITE = { "package.json": '{"scripts":{"dev":"vite"},"devDependencies":{"vite":"^6"}}', "index.html": '<div id="root"></div><script type="module" src="/src/main.jsx"></script>', "src/main.jsx": "x" };
const ports = (files: Record<string, string>, over: Partial<ProjectPorts> = {}): ProjectPorts => ({
  files: async () => new Map(Object.entries(files)),
  servers: () => [],
  commands: () => true,
  installed: async () => false,
  start: vi.fn(async (command: string) => ({ id: "s1", command, startedAt: 0, status: "running" as const })),
  shell: () => ({ status: "running", tail: "" }),
  ...over,
});
const browser = (over: Partial<AgentBrowser> = {}) =>
  ({ open: vi.fn(async () => ({ content: "Opened" })), troubles: vi.fn(async () => ({ errors: [], faults: [] })), ...over }) as unknown as AgentBrowser;

describe("a browser in Code", () => {
  it("is there when there is something to see, or about to be", () => {
    expect(hasSomethingToSee(["index.html"], "why is it slow")).toBe(true);
    expect(hasSomethingToSee([], "make a page about bread")).toBe(true);
    expect(hasSomethingToSee([], "write a parser for logs")).toBe(false);
    expect(hasSomethingToSee(["main.py"], "build an app that sorts files")).toBe(false);
    expect(hasSomethingToSee(["src/index.ts"], "add a test")).toBe(false);
  });

  it("starts the server of a project and waits for its port", async () => {
    let up: { port: number; url: string }[] = [];
    const p = ports(VITE, { servers: () => up });
    setTimeout(() => (up = [{ port: 5173, url: "https://x.example" }]), 50);
    expect(await sourceOf(p).server!.start()).toEqual({ port: 5173, url: "https://x.example" });
    expect(vi.mocked(p.start).mock.calls[0][0]).toContain("npm install");
  });

  it("does not start a second one beside one that is up, and does not wait forever for its port", async () => {
    vi.useFakeTimers();
    const p = ports(VITE, { shells: () => [{ id: "bg-1", command: "npm run dev -- --host", startedAt: 0, status: "running" }], shell: () => ({ status: "running", tail: "Local: http://localhost:5173/" }) });
    const answer = sourceOf(p).server!.start();
    await vi.advanceTimersByTimeAsync(31_000);
    vi.useRealTimers();
    expect(await answer).toEqual({ error: expect.stringContaining("Do not start it again") });
    expect(p.start).not.toHaveBeenCalled();
  });

  it("does not install again, and says what the server printed when it ends", async () => {
    const p = ports(VITE, { installed: async () => true, shell: () => ({ status: "exited", tail: "Error: no such port" }) });
    expect(await sourceOf(p).server!.start()).toEqual({ error: expect.stringContaining("no such port") });
    expect(vi.mocked(p.start).mock.calls[0][0]).not.toContain("npm install");
  });
});

describe("the check of the page after a change", () => {
  it("is only made when something that is seen was changed", async () => {
    expect(await tryPage(["README.md"], browser(), ports({ "index.html": "<p>" }), signal)).toBeNull();
    expect(await tryPage(["lib/a.ts"], browser(), ports({ "lib/a.ts": "x" }), signal)).toBeNull();
  });

  it("uses a plain page and passes on what is wrong with it", async () => {
    vi.mocked(verifyArtifactInBrowser).mockResolvedValueOnce({ fatal: [{ kind: "dead", message: "Nothing in the code answers" }], warnings: [], host: [], signature: "", ran: true, elapsedMs: 1 } as never);
    const r = await tryPage(["app.js"], browser(), ports({ "index.html": "<p>", "app.js": "" }), signal);
    expect(r).toMatchObject({ pass: false, evidence: expect.stringContaining("Nothing in the code answers") });
  });

  it("looks at a project through its server, and leaves what is only a matter of taste", async () => {
    const taste = browser({ troubles: async () => ({ errors: [], faults: ["The text is a little faint."] }) });
    expect(await tryPage(["src/main.jsx"], taste, ports(VITE), signal)).toMatchObject({ pass: true });
    const broken = browser({ troubles: async () => ({ errors: ["Uncaught TypeError: x is not a function"], faults: [] }) });
    expect(await tryPage(["src/main.jsx"], broken, ports(VITE), signal)).toMatchObject({ pass: false, evidence: expect.stringContaining("not a function") });
  });

  it("does not wait for a server where nothing can be run", async () => {
    const b = browser();
    expect(await tryPage(["src/main.jsx"], b, ports(VITE, { commands: () => false }), signal)).toBeNull();
    expect(b.open).not.toHaveBeenCalled();
  });
});
