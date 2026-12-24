import "fake-indexeddb/auto";
import * as Babel from "@babel/standalone";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import { call, filesNow, freshStores, historyNow, MODEL, openChat, text, write } from "./__fixtures__/chat-harness";
import { errorClientScript, storageStubScript } from "./artifact-bridge";
import type { Transform } from "./artifact-bundle";
import { buildArtifactDoc, verifyEntryOf } from "./artifact-doc";
import { repairLimitsFor } from "./artifact-repair";
import { runArtifactRepair } from "./artifact-repair-run";
import { verifyArtifact, type DocRun } from "./artifact-verify";
import { fileKind } from "./file-kinds";
import { runRepairTurn } from "./session/repair-turn";
import type { ChatMessage } from "./types";
import { workspaceSnapshot } from "./workspace/repo";

/**
 * Trying out what was made and mending it, with everything real but the model
 * and the frame. The frame is played by looking for a word in the document
 * that was built, so "mended" means the mended code is in there.
 */

beforeEach(freshStores);

const transform = Babel.transform as unknown as Transform;
const ORIGIN = "https://atlas.test";
const HEAD = errorClientScript() + storageStubScript();
const BROKEN = 'import { Rocket } from "lucide-react";\nexport default function App() {\n  return <div><Rocket /><h1>{missingVar}</h1></div>;\n}';
const FIXED = BROKEN.replace("return", 'const label = "NASA";\n  return').replace("missingVar", "label");

const ran = (over: Partial<DocRun> = {}): DocRun => ({ errors: [], timedOut: false, aborted: false, skipped: false, elapsedMs: 5, ...over });
/** Throws for as long as this word is in the document. */
const breaksOn = (word: string) => async (doc: string) => (doc.includes(word) ? ran({ errors: [{ kind: "error", message: `Uncaught ReferenceError: ${word} is not defined`, line: 4 }] }) : ran());

async function targetNow(prefer?: string) {
  const { files } = await workspaceSnapshot("c1");
  return verifyEntryOf(
    files.map((f) => ({ path: f.path.replace("/workspace/", ""), versions: [{ code: f.content, type: fileKind(f.path).kind }] })),
    prefer,
  );
}

/** Mend it, with a model that answers with these, one try after another. */
async function mend(entry: string, frame: (doc: string) => Promise<DocRun>, tries: WireEvent[][], limits = repairLimitsFor(), thread: ChatMessage[] = []) {
  const asked: { messages: { role: string; content: string }[] }[] = [];
  const patched: Partial<ChatMessage>[] = [];
  const onFilesChanged = vi.fn();
  const post = (body: Record<string, unknown>) => {
    const events = tries[asked.length] ?? [text("I am sorry.")];
    asked.push(structuredClone(body) as (typeof asked)[number]);
    return (async function* () {
      yield* events;
      yield { type: "usage", promptTokens: 100, completionTokens: 50 } as WireEvent;
      yield { type: "done", finishReason: events.some((e) => e.type === "tool_call") ? "tool_calls" : "stop" } as WireEvent;
    })();
  };
  const { state, verified } = await runArtifactRepair(entry, limits, {
    verify: async () => {
      const target = await targetNow(entry);
      return target && verifyArtifact({ target, origin: ORIGIN, head: HEAD, transform }, frame);
    },
    repairTurn: (instruction) =>
      runRepairTurn(
        { asstId: thread.at(-1)?.id ?? "r1", modelId: MODEL, convId: "c1", entry, instruction, path: thread, foldSummary: null, system: "sys", signal: new AbortController().signal, turnActions: false },
        { post, onFilesChanged, costOf: () => 0.02, patchMessage: (_id, p) => void patched.push(p) },
      ),
  });
  return { state, verified, asked, patched, onFilesChanged };
}

async function built(...files: [string, string][]) {
  const chat = openChat();
  await chat.say("Build me an app", [files.map(([path, code]) => write(path, code)), [text("Here it is.")]]);
  return chat;
}

describe("something that does not run", () => {
  it("is mended with the tool, and what it was before can be gone back to", async () => {
    const chat = await built(["App.jsx", BROKEN]);
    const r = await mend("App.jsx", breaksOn("missingVar"), [[call("workspace", { command: "create", path: "App.jsx", file_text: FIXED })], [text("Fixed.")]], undefined, chat.thread());
    expect(r.state.status).toBe("clean");
    expect(await historyNow()).toEqual({ "App.jsx": [BROKEN, FIXED] });
    expect(r.onFilesChanged).toHaveBeenCalled();

    const asked = JSON.stringify(r.asked[0].messages);
    expect(asked).toContain("missingVar is not defined");
    // The file goes along, so no round is lost on reading it.
    expect(r.asked[0].messages[0].content).toContain("The text of App.jsx as it is now:");
  });

  it("is mended with a whole file in the answer, whatever that calls it", async () => {
    await built(["src/App.jsx", BROKEN]);
    const long = `${FIXED}\n${"// more\n".repeat(20)}`;
    const r = await mend("src/App.jsx", breaksOn("missingVar"), [[text(`Fixed it.\n\n\`\`\`jsx\n${long}\`\`\``)]]);
    expect(r.state.status).toBe("clean");
    // Under the name it has: beside it, it would mend nothing.
    expect(Object.keys(await filesNow())).toEqual(["src/App.jsx"]);
  });

  it("is mended in the reply it stands in as well, for a device that has only the messages", async () => {
    const chat = openChat();
    await chat.say("Build me an app", [[text(`Here.\n\n\`\`\`jsx path="App.jsx"\n${BROKEN}\n\`\`\`\n\nEnjoy.`)]]);
    const r = await mend("App.jsx", breaksOn("missingVar"), [[call("workspace", { command: "str_replace", path: "App.jsx", old_str: "{missingVar}", new_str: "NASA" })], [text("Fixed.")]], undefined, chat.thread());
    expect(r.state.status).toBe("clean");
    expect(r.patched).toEqual([{ content: `Here.\n\n\`\`\`jsx path="App.jsx"\n${BROKEN.replace("{missingVar}", "NASA")}\n\`\`\`\n\nEnjoy.` }]);
  });

  it("can have its fault in another file than the one that was run", async () => {
    await built(["App.jsx", 'import Nav from "./Nav";\nexport default () => <Nav/>;'], ["Nav.jsx", "export default () => <nav>{navSentinel}</nav>;"]);
    const r = await mend("App.jsx", breaksOn("navSentinel"), [[call("workspace", { command: "str_replace", path: "Nav.jsx", old_str: "{navSentinel}", new_str: "ok" })], [text("Fixed.")]]);
    expect(r.state.status).toBe("clean");
    expect(Object.fromEntries(Object.entries(await historyNow()).map(([p, v]) => [p, v.length]))).toEqual({ "App.jsx": 1, "Nav.jsx": 2 });
  });

  it("is given up when the model changes nothing, or not what is wrong", async () => {
    await built(["App.jsx", BROKEN]);
    const sorry = await mend("App.jsx", breaksOn("missingVar"), [[text("I cannot do that.")]], repairLimitsFor());
    expect(sorry.state.gaveUpBecause).toBe("no-progress");
    expect((await historyNow())["App.jsx"]).toHaveLength(1);

    const tweaked = (n: number) => [[call("workspace", { command: "create", path: "App.jsx", file_text: `${BROKEN}\n// tweaked ${n}` })], [text("Fixed.")]];
    const tweak = await mend("App.jsx", breaksOn("missingVar"), [1, 2, 3].flatMap(tweaked), repairLimitsFor());
    expect(tweak.state.gaveUpBecause).toBe("attempts");
    // Asked for in another way each time.
    expect(new Set(tweak.state.attempts.map((a) => a.strategy)).size).toBe(3);
    expect(tweak.state.surviving[0]).toContain("missingVar");
  });
});

describe("what costs nothing", () => {
  it("is something that runs", async () => {
    await built(["App.jsx", FIXED]);
    const r = await mend("App.jsx", breaksOn("missingVar"), []);
    expect(r.state.status).toBe("clean");
    expect(r.asked).toEqual([]);
  });

  it("is a warning, which is told and not mended", async () => {
    await built(["App.jsx", FIXED]);
    const r = await mend("App.jsx", async () => ran({ errors: [{ kind: "console", message: 'Each child in a list should have a unique "key" prop.' }] }), []);
    expect(r.asked).toEqual([]);
    expect(r.state.status).toBe("clean");
    expect(r.verified?.warnings).toHaveLength(1);
  });
});

describe("what is tried out", () => {
  it("is what the person sees", async () => {
    await built(["App.jsx", FIXED]);
    const target = (await targetNow())!;
    const seen = buildArtifactDoc({ ...target, origin: ORIGIN, head: "<!--P-->", transform });
    const tried = buildArtifactDoc({ ...target, origin: ORIGIN, head: HEAD, transform });
    expect(seen.errors).toEqual([]);
    expect(tried.doc.replace(HEAD, "")).toBe(seen.doc.replace("<!--P-->", ""));
  });

  it("cannot change what the page has saved", async () => {
    await built(["App.jsx", FIXED]);
    const { doc } = buildArtifactDoc({ ...(await targetNow())!, origin: ORIGIN, head: HEAD, transform });
    expect(doc).toContain("window.storage=");
    expect(doc).not.toContain("atlas-artifact-storage");
  });
});
