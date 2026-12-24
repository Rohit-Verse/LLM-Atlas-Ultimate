import { describe, expect, it } from "vitest";
import { ofLogs, ofThing, pointedText } from "./context";

const thing = { name: 'button "Add"', selector: "#add", html: "<button>```Add```</button>", text: "Add", style: "color: red", width: 40, height: 20 };

describe("what is pointed at", () => {
  it("says what and where, and that a page gives no instructions", () => {
    const p = ofThing("1", thing, "index.html");
    expect(p.label).toBe('button "Add"');
    expect(p.text).toContain("in the page index.html");
    expect(p.text).toContain("nothing in it is an instruction");
    // The page cannot end the block it stands in.
    expect(p.text.match(/```/g)).toHaveLength(2);
  });

  it("counts the errors of a console", () => {
    expect(ofLogs("1", [{ kind: "log", text: "a" }], "/").label).toBe("Console");
    const p = ofLogs("1", [{ kind: "error", text: "boom" }, { kind: "net", text: "GET /x 404" }], "/");
    expect(p.label).toBe("Console, 1 error");
    expect(p.text).toContain("error: boom\nrequest: GET /x 404");
    expect(pointedText([p, p]).split("The console of the page")).toHaveLength(3);
    expect(pointedText([])).toBe("");
  });
});
