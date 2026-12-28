import "fake-indexeddb/auto";
import * as Babel from "@babel/standalone";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { call, filesNow, freshStores, historyNow, openChat, text, write } from "./__fixtures__/chat-harness";
import { WRITE_FILES } from "./session/finish";
import type { Transform } from "./artifact-bundle";
import { buildArtifactDoc, verifyEntryOf } from "./artifact-doc";
import { listArtifactsForConversation, pathOf } from "./artifact-repo";
import { applyFold, planCompaction } from "./compact";
import { fileKind } from "./file-kinds";
import { madeFiles } from "./made-files";
import { workspaceSnapshot } from "./workspace/repo";

/** What Atlas makes in a chat, from the question to the thing itself, over several turns. */

beforeEach(freshStores);

const PAGE = '<!DOCTYPE html><html><head><title>Coffee</title><link rel="stylesheet" href="styles.css"></head><body><h1>Coffee</h1></body></html>';
const block = (path: string, code: string) => text(`\`\`\`${path.split(".").pop()} path="${path}"\n${code}\n\`\`\`\n`);
const PLAN = (...done: string[]) => call("todo_write", { todos: ["Write the page", "Write the styles"].map((content) => ({ content, status: done.includes(content) ? "completed" : "pending" })) });

describe("asking for a page and then for a change", () => {
  it("writes the files, keeps the list, and knows both the next time", async () => {
    const chat = openChat();
    const first = await chat.say("Build me a complete landing page for a coffee shop, step by step", [
      [PLAN(), write("index.html", PAGE)],
      [write("/workspace/styles.css", "body { background: white }"), PLAN("Write the page", "Write the styles")],
      [text("Built the page and its stylesheet.")],
    ]);
    expect(first.turn.buildMode).toBe(true);
    expect(first.reply.content).toBe("Built the page and its stylesheet.");
    expect(first.changed.sort()).toEqual(["index.html", "styles.css"]);
    expect(madeFiles(first.reply)).toEqual(["index.html", "styles.css"]);
    expect(await historyNow()).toEqual({ "index.html": [PAGE], "styles.css": ["body { background: white }"] });

    const second = await chat.say(
      "make it blue",
      [[call("workspace", { command: "str_replace", path: "styles.css", old_str: "white", new_str: "blue" })], [text("It is blue now.")]],
      { openFile: "index.html" },
    );
    const { system } = second.turn;
    expect(system).toContain("- index.html (1 line), open on the person's screen");
    // It is ticked off, so there is nothing to say of it.
    expect(system).not.toContain("Your checklist, ");
    expect(system).toContain(PAGE);
    expect(second.changed).toEqual(["styles.css"]);
    expect(await historyNow()).toEqual({ "index.html": [PAGE], "styles.css": ["body { background: white }", "body { background: blue }"] });
  });

  it("is not sent back when the files are written and only the list was forgotten", async () => {
    const chat = openChat();
    const todos = ["Write style.css (theme)", "Write index.html (home)", "Final check of links"].map((content, i) => ({ content, status: i ? "pending" : "in_progress" }));
    const seen: string[] = [];
    const see = async () => {
      const now = async () => (await workspaceSnapshot(chat.id)).tasks.map((t) => t.status[0]).join("");
      // Saved a moment after it is written, and a busy computer takes longer.
      for (let i = 0; i < 100 && (await now()) === "app"; i++) await new Promise((r) => setTimeout(r, 50));
      seen.push(await now());
    };
    const first = await chat.say(
      "Build a website for a bakery with a home page and shared styles",
      [
        [call("todo_write", { todos })],
        [block("style.css", "body { color: brown }"), see, block("index.html", PAGE), text("\nAll the files are complete: `style.css` and `index.html`.")],
      ],
      { settings: { agenticMode: "always" } },
    );
    // Ticked off while it wrote, and not asked for a third round.
    expect(seen).toEqual(["dap"]);
    expect(first.bodies).toHaveLength(2);
    expect(first.reply.todos?.map((t) => t.status)).toEqual(["completed", "completed", "completed"]);

    // The next message is about one thing. With the list still open it wrote every file again.
    const second = await chat.say("Add the opening hours", [[call("workspace", { command: "str_replace", path: "index.html", old_str: "Coffee</h1>", new_str: "Coffee</h1><p>7 to 6</p>" })], [text("Added.")]]);
    expect(second.turn.system).not.toContain("Your checklist, ");
    expect(second.bodies[0].tools?.map((t) => t.function.name)).not.toContain("todo_write");
    expect(second.changed).toEqual(["index.html"]);
  });

  it("changes a page that stands in a reply, and does not show the model the old one again", async () => {
    const chat = openChat();
    const page = PAGE.replace('<link rel="stylesheet" href="styles.css">', "").replace("><", ">\n<");
    const long = `${page}\n${"<p>x</p>\n".repeat(20)}`;
    const first = await chat.say("Write a page about coffee", [[text(`Here it is.\n\n\`\`\`html\n${long}\`\`\`\n\nEnjoy.`)]]);
    expect(first.changed).toEqual(["index.html"]);

    const second = await chat.say("Call it Tea", [[call("workspace", { command: "str_replace", path: "index.html", old_str: "<h1>Coffee</h1>", new_str: "<h1>Tea</h1>" })], [text("Done.")]], { openFile: "index.html" });
    expect(second.bodies[0].tools?.map((t) => t.function.name)).toContain("workspace");
    expect((await filesNow())["index.html"]).toContain("<h1>Tea</h1>");
    expect((await historyNow())["index.html"]).toHaveLength(2);

    const third = await chat.say("What does the heading say?", [[text("Tea.")]], { openFile: "index.html" });
    expect(JSON.stringify(third.bodies[0].messages)).not.toContain("<h1>Coffee</h1>");
    expect(JSON.stringify(third.bodies[0].messages)).toContain("<h1>Tea</h1>");
    expect(third.changed).toEqual([]);
  });

  it("puts a file together that is longer than one reply", async () => {
    const chat = openChat();
    const { changed } = await chat.say("Build me a long web page", [
      [write("page.html", "<!DOCTYPE html>\n<html>\n<body>\n")],
      [call("workspace", { command: "append", path: "page.html", append_text: "<section>one</section>\n" })],
      [call("workspace", { command: "append", path: "page.html", append_text: "</body>\n</html>" })],
      [text("done")],
    ]);
    expect(changed).toEqual(["page.html"]);
    // One version for the reply, not one for each part of it.
    expect(await historyNow()).toEqual({ "page.html": ["<!DOCTYPE html>\n<html>\n<body>\n<section>one</section>\n</body>\n</html>"] });
  });

  it("keeps the files that stand in a reply by name, and not the examples beside them", async () => {
    const chat = openChat();
    await chat.say("Build a page with its own stylesheet", [[text(['```html path="index.html"', "<h1>Hi</h1>", "```", '```css path="styles.css"', "body { margin: 0 }", "```", "```bash", "npm run dev", "```"].join("\n"))]]);
    expect(await filesNow()).toEqual({ "index.html": "<h1>Hi</h1>", "styles.css": "body { margin: 0 }" });
  });

  it("knows its files and its list when the messages about them are folded away", async () => {
    const chat = openChat();
    await chat.say("Build a complete habit tracker app", [[PLAN("Write the page"), write("App.jsx", "export default function App() { return null }")], [text("shell done")]]);
    for (let i = 0; i < 14; i++) await chat.say(`turn ${i} about the tracker`, [[text(`answer ${i}`)]]);
    const plan = planCompaction(chat.thread())!;
    const folded = chat.thread().map((m) => (plan.foldIds.includes(m.id) ? { ...m, folded: true } : m));
    expect(applyFold(folded).length).toBeLessThan(folded.length);
    chat.replace(folded);

    const { turn } = await chat.say("go on", [[text("ok")]]);
    expect(turn.system).toContain("- App.jsx (1 line)");
    expect(turn.system).toContain("1. [x] Write the page\n2. [ ] Write the styles");
    expect(turn.stores).not.toBeNull();
  });
});

describe("what comes out of it", () => {
  it("is an app of several files that can be run", async () => {
    const chat = openChat();
    await chat.say("Build a React app with a nav", [
      [
        write("App.jsx", 'import Nav from "./Nav";\nimport "./app.css";\nexport default function App() { return <Nav />; }'),
        write("Nav.jsx", 'export default function Nav() { return "nav"; }'),
        write("app.css", "body { background: #000 }"),
      ],
      [text("app ready")],
    ]);
    const { files } = await workspaceSnapshot(chat.id);
    const target = verifyEntryOf(files.map((f) => ({ path: f.path.replace("/workspace/", ""), versions: [{ code: f.content, type: fileKind(f.path).kind }] })))!;
    expect(target.entry).toBe("App.jsx");
    const built = buildArtifactDoc({ ...target, origin: "https://atlas.test", transform: Babel.transform as unknown as Transform });
    expect(built.errors).toEqual([]);
    expect(built.doc).toContain("background: #000");
    expect(built.doc).toContain('"Nav.jsx"');
  });

  it("is a report or slides, laid out in pages", async () => {
    const chat = openChat();
    await chat.say("Write a report and a slide deck about it", [[write("research.md", "# Findings\n\nBody."), write("pitch.slides.md", "# One\n\n---\n\n# Two")], [text("written")]]);
    const kinds = Object.fromEntries((await listArtifactsForConversation(chat.id)).map((r) => [pathOf(r), [r.kind, r.title]]));
    expect(kinds).toEqual({ "research.md": ["document", "Findings"], "pitch.slides.md": ["slides", "One"] });
  });
});

describe("a model that gets nowhere", () => {
  const rank = (n: number) => call("atlas_catalog", { command: "rank", max_results: n });

  it("is made to write when it says that it writes and looks something up instead", async () => {
    const chat = openChat();
    const { bodies, changed, reply } = await chat.say("Build a page about the best open models", [
      [text("I'll build a page about the best open models."), rank(5)],
      [text("I have everything I need. Building the page now."), rank(3)],
      [block("index.html", PAGE), text("The page is there.")],
    ], { settings: { atlasTools: true } });
    expect(bodies.map((b) => !!b.tools)).toEqual([true, true, false]);
    expect(changed).toEqual(["index.html"]);
    expect(reply.toolCalls).toHaveLength(1);
    expect(JSON.stringify(reply.parts)).not.toContain("Building the page now");
    // What is looked up for a page goes into the page, and is not put on screen besides.
    expect(JSON.stringify(reply.parts)).not.toContain('"card"');
  });

  it("is made to write when it hands over a page that is not there", async () => {
    const chat = openChat();
    const { bodies, changed, reply } = await chat.say("Build a page about coffee", [[text("Here is your page about coffee.")], [block("index.html", PAGE), text("It has one section.")]]);
    expect(bodies[1].tools).toBeUndefined();
    expect(JSON.stringify(bodies[1].messages)).not.toContain("Here is your page");
    expect(changed).toEqual(["index.html"]);
    expect(reply.content).not.toContain("Here is your page");
  });

  it("is made to write when it only ticks its list again", async () => {
    const chat = openChat();
    const { bodies, changed, reply } = await chat.say("Build me a complete landing page for a coffee shop, step by step", [
      [PLAN()],
      [text("Now I'll write the page."), PLAN()],
      [write("index.html", PAGE)],
      [text("The page is there."), PLAN("Write the page", "Write the styles")],
      [text("Both steps are done.")],
    ]);
    expect(bodies[2].tools).toBeUndefined();
    expect(bodies[2].messages.at(-1)).toMatchObject({ role: "user", content: WRITE_FILES });
    expect(changed).toEqual(["index.html"]);
    expect(JSON.stringify(reply.parts)).not.toContain("Now I'll write the page.");
    expect(reply.stopReason).toBeUndefined();
  });

  it("is told, then refused, then stopped", async () => {
    const chat = openChat();
    // The same look at the same file, again and again. It is the repetition that says so, not that nothing is written.
    const again = () => [call("workspace", { command: "view", path: "a.html" })];
    const { reply, bodies } = await chat.say("Build me a page", [[write("a.html", "<p>a</p>")], ...Array.from({ length: 30 }, again)]);
    expect(reply.stopReason).toBe("looping");
    expect(bodies.length).toBeLessThan(14);
    expect(reply.toolCalls?.some((c) => /same/i.test(c.result ?? ""))).toBe(true);
    // What it made before that is kept.
    expect(await historyNow()).toEqual({ "a.html": ["<p>a</p>"] });
  });
});

describe("a file is written in the reply and changed with the tool", () => {
  const offered = (b: { tools?: { function: { name: string } }[] }) => b.tools?.map((t) => t.function.name) ?? [];
  const css = Array.from({ length: 40 }, (_, i) => `.r${i} { margin: ${i}px }`).join("\n");

  it("has nothing to change before there is one, and can change it in the same turn", async () => {
    const chat = openChat();
    const { bodies, turn, reply, changed } = await chat.say("Build a page with its own stylesheet and check it", [
      [block("index.html", PAGE), PLAN("Write the page")],
      [block("styles.css", css), call("workspace", { command: "str_replace", path: "index.html", old_str: "<h1>Coffee</h1>", new_str: "<h1>Tea</h1>" }), PLAN("Write the page", "Write the styles")],
      [text("Both are there.")],
    ]);
    expect(turn.system).not.toContain("- workspace");
    expect(turn.system).not.toContain("str_replace");
    expect(offered(bodies[0])).not.toContain("workspace");
    expect(offered(bodies[1])).toContain("workspace");
    expect(changed.sort()).toEqual(["index.html", "styles.css"]);
    expect(madeFiles(reply)).toEqual(["index.html", "styles.css"]);
    // One version for the reply, with what the tool did to it.
    expect(await historyNow()).toEqual({ "index.html": [PAGE.replace("Coffee</h1>", "Tea</h1>")], "styles.css": [css] });
  });

  it("is not replaced by a part of it, and the model is told", async () => {
    const chat = openChat();
    await chat.say("Make a stylesheet", [[block("styles.css", css)]]);
    const { bodies, reply, changed } = await chat.say("Make the first rule red", [
      [text("I changed the rule:\n\n"), block("styles.css", ".r0 { color: red }")],
      [call("workspace", { command: "str_replace", path: "styles.css", old_str: ".r0 { margin: 0px }", new_str: ".r0 { color: red }" })],
      [text("Now it is red.")],
    ]);
    expect(JSON.stringify(bodies[1].messages.at(-1))).toContain("a part of styles.css");
    expect(changed).toEqual(["styles.css"]);
    expect((await filesNow())["styles.css"]).toBe(css.replace(".r0 { margin: 0px }", ".r0 { color: red }"));
    expect(reply.excerpts).toEqual(["styles.css#18"]);
  });

  it("may be shown in part in an answer to a question", async () => {
    const chat = openChat();
    await chat.say("Make a stylesheet", [[block("styles.css", css)]]);
    const { bodies, reply, changed } = await chat.say("What does the first rule do?", [[text("It sets the margin:\n\n"), block("styles.css", ".r0 { margin: 0px }")]]);
    expect(bodies).toHaveLength(1);
    expect(changed).toEqual([]);
    expect(madeFiles(reply)).toEqual([]);
    expect((await filesNow())["styles.css"]).toBe(css);
  });
});

describe("a page in the middle of an answer", () => {
  it("is kept with its last line, before the rest of the answer is there", async () => {
    let then: Record<string, string> = {};
    const { reply } = await openChat().say("Build a coffee page", [
      [
        text('```html path="index.html"\n'),
        text(PAGE),
        text("\n```\n"),
        async () => {
          await vi.waitFor(async () => expect(Object.keys((then = await filesNow()))).toHaveLength(1));
        },
        text("It has a menu and opening hours."),
      ],
    ]);
    expect(then).toEqual({ "index.html": PAGE });
    expect(reply.content).toContain("opening hours");
    expect(await historyNow()).toEqual({ "index.html": [PAGE] });
  });
});

describe("a few lines of a file, under its name", () => {
  it("are a change that was not made, when the answer says it was", async () => {
    const css = Array.from({ length: 30 }, (_, i) => `.r${i} { margin: ${i}px }`).join("\n");
    const chat = openChat();
    await chat.say("Make a stylesheet", [[text(`\`\`\`css styles.css\n${css}\n\`\`\`\n`)]]);
    expect(await filesNow()).toEqual({ "styles.css": css });
    const { bodies } = await chat.say("Make the first rule red", [
      [text("I changed the first rule:\n\n```css styles.css\n.r0 { color: red }\n```\n")],
      [call("workspace", { command: "str_replace", path: "styles.css", old_str: ".r0 { margin: 0px }", new_str: ".r0 { color: red }" })],
      [text("Now it is red.")],
    ]);
    expect(JSON.stringify(bodies[1].messages.at(-1))).toContain("a part of styles.css");
    expect((await filesNow())["styles.css"]).toBe(css.replace(".r0 { margin: 0px }", ".r0 { color: red }"));
  });
});

/** What the model is told of the chat's files. */
const listed = (b: { messages: { content: unknown }[] }) => String(b.messages[0].content);

describe("a reply that is tried again", () => {
  it("starts from what there was before it, and gets nothing of the first try to see", async () => {
    const chat = openChat();
    await chat.say("Build me a landing page for a coffee shop, step by step", [[PLAN(), block("index.html", PAGE), block("old.css", "p {}")], [text("Done with half of it.")]]);
    expect(Object.keys(await filesNow()).sort()).toEqual(["index.html", "old.css"]);
    expect((await workspaceSnapshot("c1")).tasks).toHaveLength(2);

    const other = PAGE.replaceAll("Coffee", "Beans");
    const second = await chat.again([[block("index.html", other), text("Here it is.")]]);
    expect(listed(second.bodies[0])).not.toMatch(/index\.html \(|old\.css|checklist, /);
    expect(second.bodies[0].messages.some((m) => String(m.content).includes("half of it"))).toBe(false);
    expect(second.changed).toEqual(["index.html"]);
    expect(await filesNow()).toEqual({ "index.html": other });
    // Both are kept, to go back to.
    expect((await historyNow())["index.html"]).toEqual([PAGE, other]);
  });

  it("changes a page as it was, not as the first try left it", async () => {
    const chat = openChat();
    await chat.say("Build me a landing page for a coffee shop", [[block("index.html", PAGE), text("Here it is.")]]);
    await chat.say("Call it Beans", [[call("workspace", { command: "str_replace", path: "index.html", old_str: "<h1>Coffee</h1>", new_str: "<h1>Tea</h1>" })], [text("Done.")]]);
    const second = await chat.again([[call("workspace", { command: "str_replace", path: "index.html", old_str: "<h1>Coffee</h1>", new_str: "<h1>Beans</h1>" })], [text("Done.")]]);
    expect(second.reply.toolCalls?.[0].result).not.toMatch(/not found|No match/i);
    expect((await filesNow())["index.html"]).toContain("<h1>Beans</h1>");
    expect((await historyNow())["index.html"]).toHaveLength(3);
  });
});

describe("a file that only Python can make or open", () => {
  const book = new Uint8Array([80, 75, 3, 4]);
  const python = (saves: string) => ({ kind: "pyodide" as const, dispose() {}, runPython: vi.fn(async () => ({ output: "", files: [{ path: saves, bytes: book }], skippedNote: "", installed: [] })) });
  const attachments = [{ id: "a", name: "report.xlsx", kind: "xlsx" as const, mime: "", size: 5_700, text: "region,revenue\nEast,1" }];
  const ask = "In this Excel file, add a column to the first sheet that shows each region's average order value, and make the header row bold on dark blue";

  it("is named to the model, with the way to it", async () => {
    const run = python("report.xlsx");
    const said = await openChat().say(ask, [[call("run_python", { code: "save()" })], [text("I added the column.")]], { question: { attachments }, python: run, settings: { codeExecution: true } });
    expect(listed(said.bodies[0])).toContain("- report.xlsx (attached, 6 KB)");
    expect(String(said.bodies[0].messages.at(-1)!.content)).toContain("open the file itself in Python");
    expect(run.runPython).toHaveBeenCalledTimes(1);
  });

  it("is work done: the model is not sent back for having written nothing", async () => {
    const said = await openChat().say(ask, [[call("run_python", { code: "save()" })], [text("Done. I have added the column and saved the file as new.xlsx.")]], {
      question: { attachments },
      python: python("new.xlsx"),
      settings: { codeExecution: true, agenticMode: "always" },
    });
    expect(said.turn.buildMode).toBe(true);
    expect(said.bodies).toHaveLength(2);
    expect(said.reply.producedFiles).toMatchObject([{ path: "new.xlsx", size: 4 }]);
  });

  it("is not there for the second try when the first one made it", async () => {
    const chat = openChat();
    await chat.say(ask, [[call("run_python", { code: "save()" })], [text("I added the column.")]], { question: { attachments }, python: python("new.xlsx"), settings: { codeExecution: true } });
    const run = python("better.xlsx");
    const second = await chat.again([[call("run_python", { code: "save()" })], [text("I added the column.")]], { python: run, settings: { codeExecution: true } });
    expect(listed(second.bodies[0])).toContain("report.xlsx");
    expect(listed(second.bodies[0])).not.toContain("new.xlsx");
    // Nor in the folder the script finds: only what was attached, which has no bytes here.
    expect(run.runPython).toHaveBeenCalledWith("save()", [], expect.anything());
  });

  it("is on the list the model gets of the chat's files, as soon as it is made", async () => {
    const chat = openChat();
    await chat.say("Build me a landing page for a coffee shop", [[block("index.html", PAGE), text("Here it is.")]]);
    const said = await chat.say(`${ask}, and look at the files`, [[call("run_python", { code: "save()" })], [call("workspace", { command: "view" })], [text("Both are there.")]], {
      question: { attachments },
      python: python("new.xlsx"),
      settings: { codeExecution: true },
    });
    expect(said.reply.toolCalls?.find((c) => c.name === "workspace")?.result).toMatch(/index\.html[\s\S]*- report\.xlsx \(attached, 6 KB\)\n- new\.xlsx \(made here, 4 B\)/);
  });
});
