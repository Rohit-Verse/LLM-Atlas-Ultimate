import { describe, it, expect } from "vitest";
import * as Babel from "@babel/standalone";
import {
  buildArtifactDoc,
  needsTransform,
  verifyEntryOf,
  type ArtifactFileLike,
} from "./artifact-doc";
import type { Transform } from "./artifact-bundle";
import type { Artifact, ArtifactType } from "./artifact-sandbox";

/**
 * The document of a page: what the person sees and what the hidden check tries
 * out have to be the same one, or the check is about something nobody sees.
 */
const transform = Babel.transform as unknown as Transform;
const ORIGIN = "https://atlas.test";

const art = (type: ArtifactType, code: string): Artifact => ({
  type,
  lang: type,
  code,
  title: "t",
});

const file = (
  path: string,
  code: string,
  type: ArtifactType,
  complete?: boolean,
): ArtifactFileLike => ({ path, versions: [{ code, type, complete }] });

/** The document of these files, the first of which is shown. */
function build(all: Record<string, string>, type: ArtifactType, babel = true) {
  const [entry, code] = Object.entries(all)[0];
  return buildArtifactDoc({ files: new Map(Object.entries(all)), entry, artifact: art(type, code), origin: ORIGIN, transform: babel ? transform : undefined });
}

describe("needsTransform", () => {
  const needs = (path: string, code: string, type: ArtifactType) => needsTransform(path, type, new Map([[path, code]]));
  it("is for modules, and for pages with something in them to compile", () => {
    expect(needs("App.jsx", "", "react")).toBe(true);
    expect(needs("index.html", "<script>a()</script>", "html")).toBe(false);
    expect(needs("index.html", '<script type="text/babel"><A/></script>', "html")).toBe(true);
    expect(needs("page", "<p>one file without a name</p>", "html")).toBe(false);
  });
  it("is not for pictures and prose", () => {
    expect(needs("i.svg", "<svg/>", "svg")).toBe(false);
    expect(needs("r.md", "# R", "document")).toBe(false);
  });
});

describe("a component", () => {
  it("gets a page around it, with what it imports", () => {
    const { doc, errors } = build({ "App.jsx": `import { Rocket } from "lucide-react"; export default () => <Rocket/>;` }, "react");
    expect(errors).toEqual([]);
    expect(doc).toContain('<div id="root"></div>');
    for (const f of ["react.js", "react-dom.js", "lucide-react.js"]) expect(doc).toContain(`/artifact-runtime/${f}"`);
    expect(doc).toContain("ReactDOM.createRoot");
  });

  it("is shown even without a line that imports or draws", () => {
    const { doc } = build({ "App.js": "export default function App(){ return 'hi' }" }, "react");
    expect(doc).toContain("/artifact-runtime/react-dom.js");
    expect(doc).toContain("exports.default");
  });

  it("is not shown at all when it cannot run", () => {
    expect(build({ "App.jsx": 'import gsap from "gsap"; export default () => gsap;' }, "react")).toMatchObject({ doc: "", errors: [expect.stringContaining('cannot resolve import "gsap"')] });
    expect(build({ "App.jsx": "export default () => <p>" }, "react").doc).toBe("");
    expect(build({ "App.jsx": "export default 1" }, "react", false)).toMatchObject({ doc: "", errors: [expect.stringContaining("no JavaScript transform")] });
  });
});

describe("a page", () => {
  it("is itself, with its files in it", () => {
    const { doc, warnings } = build({ "index.html": '<html><head><link rel="stylesheet" href="s.css"></head><body>hi</body></html>', "s.css": "body{color:red}" }, "html");
    expect(doc).toContain("color:red");
    expect(warnings).toEqual([]);
    expect(doc).not.toContain('id="root"');
  });

  it("is shown while its files are still being written", () => {
    const { doc, errors, warnings } = build({ "index.html": '<link rel="stylesheet" href="missing.css">hi' }, "html");
    expect(errors).toEqual([]);
    expect(warnings.join()).toContain("missing.css");
    expect(doc).toContain("hi");
  });

  it("is what was handed in when it is not among the files", () => {
    const r = buildArtifactDoc({ files: new Map([["other.css", "a{}"]]), entry: "index.html", artifact: art("html", "<p>handed in</p>"), origin: ORIGIN });
    expect(r.doc).toContain("handed in");
  });
});

describe("everything else", () => {
  it("is a drawing in the middle of a page, or nothing", () => {
    const { doc } = build({ "i.svg": '<?xml version="1.0"?><svg/>' }, "svg");
    expect(doc).toContain("place-items:center");
    expect(doc).not.toContain("<?xml");
    expect(build({ "r.md": "# Report" }, "document")).toEqual({ doc: "", errors: [], warnings: [] });
  });
});

describe("the CSP leads every executable document", () => {
  it("puts the policy before any script tag, in every mode", () => {
    const cases: [ArtifactType, string, string][] = [
      ["react", "App.jsx", "export default () => null;"],
      ["html", "index.html", "<html><head></head><body><script>1</script></body></html>"],
      ["svg", "i.svg", "<svg/>"],
    ];
    for (const [type, entry, code] of cases) {
      const r = buildArtifactDoc({
        files: new Map([[entry, code]]),
        entry,
        artifact: art(type, code),
        origin: ORIGIN,
        transform,
      });
      const csp = r.doc.indexOf("Content-Security-Policy");
      const script = r.doc.indexOf("<script");
      expect(csp, type).toBeGreaterThan(-1);
      if (script > -1) expect(csp, type).toBeLessThan(script);
    }
  });
});

describe("verifyEntryOf", () => {
  it("returns nothing for prose, decks and diagrams", () => {
    expect(verifyEntryOf([file("r.md", "# R", "document")])).toBeNull();
    expect(verifyEntryOf([file("d.md", "a", "slides")])).toBeNull();
    expect(verifyEntryOf([file("d.mmd", "graph TD", "mermaid")])).toBeNull();
    expect(verifyEntryOf([file("a.py", "x=1", "code")])).toBeNull();
    expect(verifyEntryOf([])).toBeNull();
  });

  it("picks the page, not the stylesheet", () => {
    const t = verifyEntryOf([
      file("styles.css", "body{}", "code"),
      file("index.html", "<html></html>", "html"),
    ]);
    expect(t?.entry).toBe("index.html");
    // Non-runnable files stay in the map: the page links to them.
    expect(t?.files.has("styles.css")).toBe(true);
  });

  it("refuses a still-streaming artifact", () => {
    // A fence whose closing marker has not arrived is a fragment. Running it
    // would manufacture errors the model did not make.
    expect(verifyEntryOf([file("App.jsx", "export default (", "react", false)])).toBeNull();
  });

  it("takes only the newest version of each file", () => {
    const t = verifyEntryOf([
      {
        path: "App.jsx",
        versions: [
          { code: "v1", type: "react" },
          { code: "v2", type: "react" },
        ],
      },
    ]);
    expect(t?.files.get("App.jsx")).toBe("v2");
  });
});

describe("the preview and the check build the same document", () => {
  const CODE = `
import { motion } from "framer-motion";
import { Rocket } from "lucide-react";
export default function App(){ return <motion.div className="flex gap-4"><Rocket/></motion.div>; }
`;
  const PANEL_HEAD = "<script>/*storage+error+print*/</script>";
  const VERIFY_HEAD = "<script>/*stub-storage+error*/</script>";

  const withHead = (head: string) =>
    buildArtifactDoc({
      files: new Map([["App.jsx", CODE]]),
      entry: "App.jsx",
      artifact: art("react", CODE),
      origin: ORIGIN,
      head,
      transform,
    });

  it("differs only by the injected head", () => {
    const panel = withHead(PANEL_HEAD);
    const verify = withHead(VERIFY_HEAD);
    expect(panel.errors).toEqual([]);
    expect(verify.errors).toEqual([]);
    // Remove each document's own head marker; what is left must be identical.
    expect(verify.doc.replace(VERIFY_HEAD, "")).toBe(panel.doc.replace(PANEL_HEAD, ""));
  });

  it("ships the same runtime scripts to both", () => {
    const tags = (d: string) => (d.match(/artifact-runtime\/[\w.-]+/g) ?? []).sort();
    expect(tags(withHead(VERIFY_HEAD).doc)).toEqual(tags(withHead(PANEL_HEAD).doc));
    // And the ones this artifact actually needs are among them.
    expect(tags(withHead(PANEL_HEAD).doc).join()).toContain("framer-motion.js");
    expect(tags(withHead(PANEL_HEAD).doc).join()).toContain("lucide-react.js");
    expect(tags(withHead(PANEL_HEAD).doc).join()).toContain("atlas-shims.js");
  });

  it("holds for a multi-file build too", () => {
    const files = new Map([
      ["src/App.jsx", `import Nav from "./Nav"; export default () => <Nav/>;`],
      ["src/Nav.jsx", `export default () => <nav/>;`],
    ]);
    const one = buildArtifactDoc({
      files,
      entry: "src/App.jsx",
      artifact: art("react", files.get("src/App.jsx")!),
      origin: ORIGIN,
      head: PANEL_HEAD,
      transform,
    });
    const two = buildArtifactDoc({
      files,
      entry: "src/App.jsx",
      artifact: art("react", files.get("src/App.jsx")!),
      origin: ORIGIN,
      head: VERIFY_HEAD,
      transform,
    });
    expect(one.errors).toEqual([]);
    expect(two.doc.replace(VERIFY_HEAD, "")).toBe(one.doc.replace(PANEL_HEAD, ""));
  });
});
