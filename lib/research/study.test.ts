import { describe, expect, it } from "vitest";
import type { StudyLog } from "@/lib/chat/types";
import { gapsIn, planText, questionsIn, questionsOf, studied, study, type StudyPorts } from "./study";

const PLAN = "1. How tall is the tower? | tower height\n2. Who built it? | tower builder\n3. What do critics say? | tower criticism";
const PAGES: Record<string, string> = {
  "https://a.org/height": "Opening hours are nine to five.\nThe tower is 214 metres tall, measured in 2024.\nTickets cost nine euros.",
  "https://b.org/builder": "The tower was built by Ada Quill between 1929 and 1931.",
  "https://c.org/critics": "Cookies help us. Subscribe to our newsletter.",
  "https://d.org/critics": "Critics say the tower blocks the light of the harbour.",
};
const found = (...urls: string[]) => ({ sources: urls.map((url) => ({ url, title: url, snippet: "from the list" })) });

function world(over: Partial<StudyPorts> = {}) {
  const asked: string[] = [];
  const searched: string[] = [];
  const read: string[] = [];
  let last: StudyLog | undefined;
  const ports: StudyPorts = {
    ask: async (system, prompt) => {
      asked.push(prompt);
      if (system.startsWith("You plan")) return PLAN;
      return /blocks the light/.test(prompt) ? "DONE" : "3 | tower harbour light complaint";
    },
    approve: async () => ({ approved: true }),
    search: async (q) => {
      searched.push(q);
      return /height/.test(q) ? found("https://a.org/height") : /builder/.test(q) ? found("https://b.org/builder") : /complaint/.test(q) ? found("https://d.org/critics") : found("https://c.org/critics");
    },
    read: async (url) => {
      read.push(url);
      return PAGES[url] ? { title: url, content: PAGES[url] } : { error: "gone" };
    },
    onProgress: (l) => (last = structuredClone(l)),
    signal: new AbortController().signal,
    ...over,
  };
  return { ports, asked, searched, read, log: () => last };
}

describe("study", () => {
  it("reads the pages, and looks further for what is not answered", async () => {
    const w = world();
    const got = (await study("Tell me about the tower", "", "Today.", w.ports))!;
    expect(w.searched).toEqual(["tower height", "tower builder", "tower criticism", "tower harbour light complaint"]);
    const height = got.sources.find((s) => s.url.includes("height"))!;
    expect(height.snippet).toContain("214 metres");
    expect(got.sources.some((s) => s.snippet.includes("blocks the light"))).toBe(true);
    // The page that had nothing to say keeps what the search said, after those that do.
    expect(got.sources.at(-1)!.snippet).toBe("from the list");
    expect(got.log.questions).toHaveLength(3);
    expect(w.log()!.steps.filter((s) => s.kind === "check").map((s) => s.gaps?.length)).toEqual([1, 0]);
  });

  it("goes by the plan as the person left it", async () => {
    const w = world({ approve: async (plan) => ({ approved: true, plan: plan.replace("2. Who built it?\n3. What do critics say?", "2. What does a ticket cost?") }) });
    const got = (await study("Tell me about the tower", "", "", w.ports))!;
    expect(got.log.questions).toEqual(["How tall is the tower?", "What does a ticket cost?"]);
    expect(w.searched.slice(0, 2)).toEqual(["tower height", "What does a ticket cost?"]);
  });

  it("changes the plan when it is told what is wrong with it, and stops at a plain no", async () => {
    let n = 0;
    const w = world({ approve: async () => (n++ ? { approved: true } : { approved: false, feedback: "Also the lift" }) });
    await study("The tower", "", "", w.ports);
    expect(w.asked[1]).toContain("Also the lift");
    const no = world({ approve: async () => ({ approved: false }) });
    expect(await study("The tower", "", "", no.ports)).toBeNull();
    expect(no.searched).toEqual([]);
  });

  it("does without a model that answers", async () => {
    const w = world({ ask: async () => "" });
    const got = (await study("tower height", "", "", w.ports))!;
    expect(w.searched[0]).toBe("tower height");
    expect(got.sources.length).toBeGreaterThan(0);
  });

  it("does not stop for a search or a page that fails", async () => {
    const w = world({ read: async (url) => (url.includes("height") ? { error: "blocked" } : { title: "", content: PAGES[url] ?? "" }) });
    const got = (await study("The tower", "", "", w.ports))!;
    expect(got.log.steps.find((s) => s.what.includes("height") && s.kind === "read")).toMatchObject({ state: "failed", why: "blocked" });
    expect(got.sources.some((s) => s.snippet.includes("Ada Quill"))).toBe(true);
    const none = world({ search: async () => Promise.reject(new Error("offline")) });
    expect((await study("The tower", "", "", none.ports))!.sources).toEqual([]);
  });

  it("ends when it is stopped, and when time is up", async () => {
    const run = new AbortController();
    const w = world({ signal: run.signal, search: async () => (run.abort(), found()) });
    expect(await study("The tower", "", "", w.ports)).toBeNull();
    let t = 0;
    const slow = world({ now: () => (t += 60_000) });
    expect((await study("The tower", "", "", slow.ports))!.log.steps.length).toBeLessThan(8);
  });
});

it("shows how far each question is", () => {
  const log: StudyLog = { questions: ["a?", "b?"], steps: [] };
  expect(studied(log, false).map((q) => q.state)).toEqual(["doing", "doing"]);
  log.steps.push({ kind: "check", what: "", state: "done", gaps: ["b?"] });
  expect(studied(log, false).map((q) => q.state)).toEqual(["done", "doing"]);
  expect(studied(log, true).map((q) => q.state)).toEqual(["done", "done"]);
});

describe("what a model writes", () => {
  it("is read as questions, whatever is around them", () => {
    expect(questionsIn("Here are the questions:\n- **How tall?** | tower height\n2) Who built it?\nsome words\nHow tall? | again")).toEqual([
      { text: "How tall?", search: "tower height" },
      { text: "Who built it?", search: "Who built it?" },
    ]);
    const plan = planText([{ text: "How tall?" }]);
    expect(questionsOf(plan, [{ text: "How tall?", search: "x" }])).toEqual([{ text: "How tall?", search: "x" }]);
  });
  it("is read as gaps", () => {
    expect(gapsIn("Question numbers:\n2 | other words\n9 | no such one\n1. more words", 3)).toEqual([
      { question: 1, search: "other words" },
      { question: 0, search: "more words" },
    ]);
    expect(gapsIn("DONE", 3)).toEqual([]);
  });
});
