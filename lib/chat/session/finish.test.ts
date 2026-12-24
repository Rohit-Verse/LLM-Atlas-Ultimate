import { describe, expect, it } from "vitest";
import type { WorkspaceTask } from "@/lib/chat/workspace/types";
import { createBuildFinishCheck } from "./finish";

const task = (title: string, status: WorkspaceTask["status"]): WorkspaceTask => ({ id: title, conversationId: "c", title, status, order: 0 });

describe("createBuildFinishCheck", () => {
  it("has a build that wrote nothing written", () => {
    for (const text of ["I've created the landing page.", "I have all I need. Building the page now."]) {
      expect(createBuildFinishCheck()(text, { changed: false, tasks: [] })).toEqual({ write: true });
    }
  });

  it("questions a change that was not made, once", () => {
    const check = createBuildFinishCheck();
    const state = { changed: false, tasks: [], files: ["index.html"] };
    expect(check("I've changed the heading.", state)).toContain("nothing was written");
    expect(check("I've changed the heading.", state)).toBeNull();
  });

  it("questions one that hands over what is not there", () => {
    const hands = (text: string) => createBuildFinishCheck()(text, { changed: false, tasks: [] });
    expect(hands("I have the details. Here is your one-page summary card, a single HTML file with a chart.")).toEqual({ write: true });
    expect(hands("Here's how the page would work: it loads the list first.")).toBeNull();
    expect(hands("Which colours should the page have?")).toBeNull();
  });

  it("counts code in the reply, and a real write, as delivered", () => {
    expect(createBuildFinishCheck()("I've created it:\n```html\n<p>\n```", { changed: false, tasks: [] })).toBeNull();
    expect(createBuildFinishCheck()("I've created it.", { changed: true, tasks: [] })).toBeNull();
  });

  it("holds a build to its plan, but not to a step that is blocked", () => {
    const tasks = [task("Hero", "done"), task("Pricing", "pending"), task("Payments", "blocked")];
    const said = createBuildFinishCheck()("This is the page with its hero.", { changed: true, tasks });
    expect(said).toContain("- Pricing");
    expect(said).not.toContain("Payments");
  });
});

describe("a list the model did not keep", () => {
  const tasks = ["Write style.css", "Write index.html", "Final check of the links"].map((t) => task(t, "pending"));
  const files = ["css/style.css", "index.html"];
  const ask = (content: string, written: string[]) => createBuildFinishCheck()(content, { changed: true, tasks, files, written });

  it("does not send it back to write what is written", () => {
    expect(ask("All the files are complete, and the pages link to each other.", files)).toBeNull();
  });

  it("asks for the file that is missing, whatever the answer says", () => {
    const said = ask("All the files are complete.", ["css/style.css"]);
    expect(said).toContain("an open step:\n- Write index.html\n");
    expect(said).toContain("nothing has to be written a second time");
  });

  it("asks about a step that names no file, unless the answer says it is over", () => {
    expect(ask("Here are the two files.", files)).toContain("an open step:\n- Final check of the links");
  });
});

describe("the last step of a list", () => {
  const list = (last: string, status: WorkspaceTask["status"] = "active") => [task("Write index.html", "done"), task(last, status)];
  const ask = (tasks: WorkspaceTask[], files = ["index.html", "css/styles.css"]) => createBuildFinishCheck()("This is the page.", { changed: true, tasks, files });

  it("ends with the answer it was written in", () => {
    expect(ask(list("Review the files and sum up"))).toBeNull();
    expect(ask(list("Write `styles.css`."))).toBeNull();
  });

  it("does not when it is about a file that is not there, or was never begun", () => {
    expect(ask(list("Write script.js"))).toContain("- Write script.js");
    expect(ask(list("Review the files and sum up", "pending"))).toContain("- Review");
  });
});

describe("a part shown instead of a change", () => {
  it("is sent back once, by name", () => {
    const check = createBuildFinishCheck();
    const state = { changed: false, tasks: [], parts: ["styles.css"] };
    expect(check("I changed the colour:", state)).toContain("a part of styles.css, so the file has not changed");
    expect(check("Done:\n```css\n```", state)).toBeNull();
  });
});
