import { describe, it, expect } from "vitest";
import { ARTIFACT_SANDBOX, TRIAL_SANDBOX, cspFor, withCsp } from "./artifact-sandbox";

const ORIGIN = "https://atlas.test";

describe("ARTIFACT_SANDBOX", () => {
  // This is the regression guard for the original vulnerability: the panel used
  // `allow-scripts allow-same-origin`, which put model-generated code on Atlas's
  // own origin with read access to the localStorage holding the user's API key.
  it("never grants allow-same-origin", () => {
    expect(ARTIFACT_SANDBOX).not.toContain("allow-same-origin");
  });

  it("lets a page do what pages do: scripts, forms, dialogs, downloads", () => {
    expect(ARTIFACT_SANDBOX.split(" ")).toEqual(expect.arrayContaining(["allow-scripts", "allow-forms", "allow-modals", "allow-popups", "allow-downloads"]));
  });

  it("lets a page nobody has asked for do nothing anyone would notice", () => {
    expect(TRIAL_SANDBOX.split(" ").sort()).toEqual(["allow-forms", "allow-scripts"]);
  });

  it("never lets a page take the place of the app around it", () => {
    for (const s of [ARTIFACT_SANDBOX, TRIAL_SANDBOX]) expect(s).not.toMatch(/same-origin|top-navigation|popups-to-escape/);
  });
});

describe("cspFor", () => {
  const csp = cspFor(ORIGIN);

  it("denies everything by default", () => {
    expect(csp).toContain("default-src 'none'");
  });

  it("blocks all outbound connections", () => {
    expect(csp).toContain("connect-src 'none'");
  });

  it("permits no remote script host other than Atlas itself", () => {
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(scriptSrc).toBeDefined();
    const hosts = (scriptSrc ?? "").match(/https?:\/\/[^\s;]+/g) ?? [];
    expect(hosts).toEqual([ORIGIN]);
  });

  it("does not allow remote image loads, which would be an exfiltration channel", () => {
    const imgSrc = csp.split("; ").find((d) => d.startsWith("img-src")) ?? "";
    const hosts = imgSrc.match(/https?:\/\/[^\s;]+/g) ?? [];
    expect(hosts).toEqual([ORIGIN]);
  });

  it("blocks form submission and plugin content", () => {
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
  });
});

describe("withCsp", () => {
  const first = '<!DOCTYPE html><meta http-equiv="Content-Security-Policy"';

  it("comes before anything the page could run, wherever the page puts that", () => {
    for (const page of ["<!doctype html>\n<html lang=\"en\"><head><script>1</script></head></html>", "<script>1</script><head></head>", "<!-- <head> --><script>1</script>", '<header class="x">h</header>', "<html><body>x</body></html>", ""]) {
      expect(withCsp(page, ORIGIN).startsWith(first), page).toBe(true);
    }
  });

  it("is followed by what Atlas adds, and then by the page as it was written", () => {
    const out = withCsp('<!DOCTYPE html><html lang="de" class="dark"><head><title>t</title></head><body>x</body></html>', ORIGIN, "<script>ours</script>");
    expect(out).toMatch(/"><script>ours<\/script>\s*<html lang="de" class="dark"><head><title>t<\/title><\/head><body>x<\/body><\/html>$/);
    expect(out.match(/<!doctype/gi)).toHaveLength(1);
  });

  it("wraps a bare fragment", () => {
    const out = withCsp("<div>hi</div>", ORIGIN);
    expect(out.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(out).toContain("<div>hi</div>");
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<div>"));
  });

});
