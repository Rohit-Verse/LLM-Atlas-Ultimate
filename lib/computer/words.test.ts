import { describe, expect, it } from "vitest";
import { credsFromPaste, helperCommand } from "./pairing";
import { covers, siteOf, wantsTheWeb } from "./store";

describe("which site a yes is for", () => {
  it("is asked about by its name, and not on this computer", () => {
    expect(siteOf("https://www.GitHub.com/a?b#c")).toBe("github.com");
    expect(siteOf("http://localhost:3000/")).toBeNull();
    expect(siteOf("http://127.0.0.1:80/")).toBeNull();
    expect(siteOf("http://192.168.1.1/")).toBe("192.168.1.1");
    expect(siteOf("https://localhost.evil.com/")).toBe("localhost.evil.com");
    expect(siteOf("about:blank")).toBeNull();
  });
  it("holds for what is under it and for nothing beside it", () => {
    expect(covers(["github.com"], "gist.github.com")).toBe(true);
    expect(covers(["github.com"], "notgithub.com")).toBe(false);
    expect(covers(["mail.google.com"], "google.com")).toBe(false);
  });
});

it("knows when the web is meant", () => {
  for (const t of ["Open github.com and star it", "Go to my inbox", "what does localhost:3000 show", "I have signed in"]) expect(wantsTheWeb(t), t).toBe(true);
  for (const t of ["Write a poem about rain", "What is 12 percent of 80?", "Build a web page with a shopping list", "Make me a website for a bakery"]) expect(wantsTheWeb(t), t).toBe(false);
});

describe("the line that starts the helper", () => {
  it("names the folder, this Atlas and what it may do", () => {
    expect(helperCommand({ folder: 'C:\\my "app"\\', may: "all", atlas: "http://localhost:3000" })).toBe('node runner/atlas-runner.mjs --root "C:\\my app"');
    expect(helperCommand({ may: "look", atlas: "http://localhost:3110" })).toBe('node runner/atlas-runner.mjs --root "." --atlas http://localhost:3110 --read-only');
  });
  it("takes the link, or the code in it", () => {
    const creds = { url: "http://127.0.0.1:4377", token: "abcdefghijklmnop_-1" };
    expect(credsFromPaste(` http://localhost:3110/code/connect#runner=${encodeURIComponent(creds.url)}&token=${creds.token}\n`)).toEqual(creds);
    expect(credsFromPaste(creds.token)).toEqual(creds);
    expect(credsFromPaste("hello there")).toBeNull();
  });
});
