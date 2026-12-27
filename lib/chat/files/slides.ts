/**
 * What is on the slides of a PowerPoint file and where: enough to see that
 * everything has its place, and to draw them. Not a PowerPoint: animations,
 * shadows and shapes other than boxes and ovals are left out.
 */

export interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  color?: string;
  size: number;
}
export interface Paragraph {
  text: string;
  runs: Run[];
  /** In points. */
  size: number;
  align: "left" | "center" | "right" | "justify";
  bullet: boolean;
  level: number;
}
export interface Chart {
  kind: "bar" | "line" | "pie";
  names: string[];
  series: { name: string; values: number[]; color?: string }[];
}
export interface Shape {
  kind: "shape" | "picture" | "table" | "chart";
  /** In EMU, 914,400 to the inch. Missing when the file does not say. */
  box?: { left: number; top: number; width: number; height: number };
  fill?: string;
  line?: string;
  round?: "corners" | "oval";
  anchor: "top" | "middle" | "bottom";
  paragraphs: Paragraph[];
  rows?: { text: string; fill?: string; color?: string; bold: boolean; size: number }[][];
  picture?: { bytes: Uint8Array; mime: string };
  chart?: Chart;
}
export interface Slide {
  background?: string;
  shapes: Shape[];
}

// ── XML, as much as this needs ──────────────────────────────────────────────

interface Node {
  tag: string;
  at: Record<string, string>;
  in: Node[];
  text: string;
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (t: string) => t.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : (NAMED[name] ?? all)));

function parse(xml: string): Node {
  const root: Node = { tag: "", at: {}, in: [], text: "" };
  const open = [root];
  for (const m of xml.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<[?!][^>]*>|([^<]+)/g)) {
    const [, closing, tag, attributes, single, text] = m;
    const top = open[open.length - 1];
    if (text !== undefined) top.text += plain(text);
    else if (!tag) continue;
    else if (closing) {
      if (open.length > 1) open.pop();
    } else {
      const at: Record<string, string> = {};
      for (const a of attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) at[a[1]] = plain(a[2] ?? a[3]);
      const node: Node = { tag, at, in: [], text: "" };
      top.in.push(node);
      if (!single) open.push(node);
    }
  }
  return root;
}
const child = (n: Node | undefined, tag: string) => n?.in.find((c) => c.tag === tag);
const at = (n: Node | undefined, ...path: string[]) => path.reduce<Node | undefined>((x, t) => child(x, t), n);
function all(n: Node | undefined, tag: string): Node[] {
  return n ? n.in.flatMap((c) => (c.tag === tag ? [c] : all(c, tag))) : [];
}

// ── The slides ──────────────────────────────────────────────────────────────

type Box = NonNullable<Shape["box"]>;
const ALIGN: Record<string, Paragraph["align"]> = { ctr: "center", r: "right", just: "justify" };
const ANCHOR: Record<string, Shape["anchor"]> = { ctr: "middle", b: "bottom" };
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const SAME: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

export async function slidesOf(bytes: Uint8Array): Promise<{ width: number; height: number; slides: Slide[] }> {
  const { strFromU8, unzipSync } = await import("fflate");
  const parts = unzipSync(bytes);
  if (!parts["ppt/presentation.xml"]) throw new Error("there are no slides in it");
  const read = (path: string | undefined) => (path && parts[path] ? parse(strFromU8(parts[path])) : undefined);
  /** What a part refers to, by id. */
  const relations = (path: string) => {
    const dir = path.slice(0, path.lastIndexOf("/"));
    const out = new Map<string, { target: string; type: string }>();
    for (const r of all(read(`${dir}/_rels/${path.slice(dir.length + 1)}.rels`), "Relationship")) {
      const steps = r.at.Target.startsWith("/") ? r.at.Target.slice(1).split("/") : `${dir}/${r.at.Target}`.split("/");
      const target: string[] = [];
      for (const s of steps) if (s === "..") target.pop();
      else target.push(s);
      out.set(r.at.Id, { target: target.join("/"), type: r.at.Type.split("/").pop() ?? "" });
    }
    return out;
  };
  const refer = (path: string, type: string) => [...relations(path).values()].find((r) => r.type === type)?.target;

  const deck = child(read("ppt/presentation.xml"), "p:presentation");
  const size = child(deck, "p:sldSz");
  const order = relations("ppt/presentation.xml");
  const themePath = refer("ppt/presentation.xml", "theme") ?? Object.keys(parts).find((p) => /^ppt\/theme\/theme\d+\.xml$/.test(p));
  const theme = new Map(all(read(themePath), "a:clrScheme").flatMap((s) => s.in.map((c) => [c.tag.slice(2), c.in[0]?.at.lastClr ?? c.in[0]?.at.val] as const)));

  const color = (fill: Node | undefined): string | undefined => {
    const c = child(fill, "a:solidFill")?.in[0] ?? (fill?.tag === "a:solidFill" ? fill.in[0] : undefined);
    if (!c) return undefined;
    if (c.tag === "a:srgbClr") return `#${c.at.val}`;
    const known = c.tag === "a:schemeClr" ? theme.get(SAME[c.at.val] ?? c.at.val) : c.at.lastClr;
    return known ? `#${known}` : undefined;
  };

  const slides = all(deck, "p:sldId").map((s): Slide => {
    const path = order.get(s.at["r:id"])?.target ?? "";
    const slide = child(read(path), "p:sld");
    const links = relations(path);
    const layoutPath = refer(path, "slideLayout");
    const layout = child(read(layoutPath), "p:sldLayout");
    const master = child(read(layoutPath && refer(layoutPath, "slideMaster")), "p:sldMaster");
    /** Where a placeholder is when the slide leaves that to its layout. */
    const inherited = (ph: Node | undefined): Node[] => {
      if (!ph) return [];
      const same = (sp: Node) => {
        const p = at(sp, "p:nvSpPr", "p:nvPr", "p:ph");
        if (!p) return false;
        return ph.at.idx && ph.at.idx !== "0" ? p.at.idx === ph.at.idx : (p.at.type ?? "body").replace("ctrTitle", "title") === (ph.at.type ?? "body").replace("ctrTitle", "title");
      };
      const kind = (sp: Node) => (at(sp, "p:nvSpPr", "p:nvPr", "p:ph")?.at.type ?? "body") === ((ph.at.type ?? "body").replace("ctrTitle", "title").replace("subTitle", "body") || "body");
      return [all(layout, "p:sp").find(same), all(master, "p:sp").find(kind)].filter((x) => x !== undefined);
    };

    const boxOf = (xfrm: Node | undefined, within: (b: Box) => Box): Box | undefined => {
      const off = child(xfrm, "a:off");
      const ext = child(xfrm, "a:ext");
      return off && ext ? within({ left: +off.at.x, top: +off.at.y, width: +ext.at.cx, height: +ext.at.cy }) : undefined;
    };

    const paragraphsOf = (body: Node | undefined, usual: number, bullets: boolean): Paragraph[] =>
      (body?.in ?? [])
        .filter((p) => p.tag === "a:p")
        .map((p) => {
          const pr = child(p, "a:pPr");
          const base = +(child(pr, "a:defRPr")?.at.sz ?? 0) / 100 || usual;
          const runs = p.in.flatMap((r): Run[] => {
            if (r.tag === "a:br") return [{ text: "\n", bold: false, italic: false, size: base }];
            if (r.tag !== "a:r" && r.tag !== "a:fld") return [];
            const rp = child(r, "a:rPr");
            return [{ text: child(r, "a:t")?.text ?? "", bold: rp?.at.b === "1", italic: rp?.at.i === "1", color: color(rp), size: +(rp?.at.sz ?? 0) / 100 || base }];
          });
          const text = runs.map((r) => r.text).join("");
          return {
            text,
            runs,
            size: Math.max(0, ...runs.filter((r) => r.text.trim()).map((r) => r.size)) || +(child(p, "a:endParaRPr")?.at.sz ?? 0) / 100 || base,
            align: ALIGN[pr?.at.algn ?? ""] ?? "left",
            bullet: child(pr, "a:buNone") ? false : !!child(pr, "a:buChar") || !!child(pr, "a:buAutoNum") || (bullets && !!text.trim()),
            level: +(pr?.at.lvl ?? 0),
          };
        });

    const chartOf = (path: string | undefined): Chart | undefined => {
      const plot = all(read(path), "c:plotArea")[0];
      const kind = plot?.in.find((n) => /^c:\w*[cC]hart$/.test(n.tag));
      if (!kind) return undefined;
      const points = (n: Node | undefined) => all(n, "c:pt").map((p) => child(p, "c:v")?.text ?? "");
      const series = all(kind, "c:ser");
      return {
        kind: /line|area|scatter/i.test(kind.tag) ? "line" : /pie|doughnut/i.test(kind.tag) ? "pie" : "bar",
        names: points(child(series[0], "c:cat") ?? child(series[0], "c:xVal")),
        series: series.map((x) => ({ name: points(child(x, "c:tx"))[0] ?? "", values: points(child(x, "c:val") ?? child(x, "c:yVal")).map(Number), color: color(child(x, "c:spPr")) })),
      };
    };

    const shapesOf = (tree: Node | undefined, within: (b: Box) => Box): Shape[] =>
      (tree?.in ?? []).flatMap((n): Shape[] => {
        const pr = child(n, "p:spPr");
        if (n.tag === "p:grpSp") {
          const x = at(n, "p:grpSpPr", "a:xfrm");
          const outer = boxOf(x, within);
          const off = child(x, "a:chOff");
          const ext = child(x, "a:chExt");
          if (!outer || !off || !ext) return shapesOf(n, within);
          const sx = outer.width / (+ext.at.cx || 1);
          const sy = outer.height / (+ext.at.cy || 1);
          return shapesOf(n, (b) => ({ left: outer.left + (b.left - +off.at.x) * sx, top: outer.top + (b.top - +off.at.y) * sy, width: b.width * sx, height: b.height * sy }));
        }
        if (n.tag === "p:sp" || n.tag === "p:cxnSp") {
          const ph = at(n, "p:nvSpPr", "p:nvPr", "p:ph");
          const from = inherited(ph);
          const body = child(n, "p:txBody");
          const title = /title/i.test(ph?.at.type ?? "");
          const box = boxOf(child(pr, "a:xfrm"), within) ?? from.map((f) => boxOf(at(f, "p:spPr", "a:xfrm"), (b) => b)).find(Boolean);
          const geometry = child(pr, "a:prstGeom")?.at.prst;
          const paragraphs = paragraphsOf(body, title ? 40 : ph ? 24 : 18, !!ph && !title && ph.at.type !== "subTitle");
          // An empty placeholder is not shown.
          if (ph && !paragraphs.some((p) => p.text.trim())) return [];
          return [
            {
              kind: "shape",
              box,
              fill: color(pr),
              line: child(child(pr, "a:ln"), "a:noFill") ? undefined : color(child(pr, "a:ln")),
              round: geometry === "ellipse" ? "oval" : geometry === "roundRect" ? "corners" : undefined,
              anchor: ANCHOR[child(body, "a:bodyPr")?.at.anchor ?? at(from[0], "p:txBody", "a:bodyPr")?.at.anchor ?? ""] ?? "top",
              paragraphs,
            },
          ];
        }
        if (n.tag === "p:pic") {
          const target = links.get(at(n, "p:blipFill", "a:blip")?.at["r:embed"] ?? "")?.target;
          const mime = MIME[target?.split(".").pop()?.toLowerCase() ?? ""];
          return [{ kind: "picture", box: boxOf(child(pr, "a:xfrm"), within), anchor: "top", paragraphs: [], picture: target && mime && parts[target] ? { bytes: parts[target], mime } : undefined }];
        }
        if (n.tag === "p:graphicFrame") {
          const box = boxOf(child(n, "p:xfrm"), within);
          const data = at(n, "a:graphic", "a:graphicData");
          const table = child(data, "a:tbl");
          if (table) {
            const rows = all(table, "a:tr").map((r) =>
              all(r, "a:tc").map((c) => {
                const ps = paragraphsOf(child(c, "a:txBody"), 18, false);
                const run = ps.flatMap((p) => p.runs)[0];
                return { text: ps.map((p) => p.text).join("\n"), fill: color(child(c, "a:tcPr")), color: run?.color, bold: !!run?.bold, size: ps[0]?.size ?? 18 };
              }),
            );
            return [{ kind: "table", box, anchor: "top", paragraphs: [], rows }];
          }
          return [{ kind: "chart", box, anchor: "top", paragraphs: [], chart: chartOf(links.get(child(data, "c:chart")?.at["r:id"] ?? "")?.target) }];
        }
        return [];
      });

    const behind = (n: Node | undefined) => color(at(n, "p:cSld", "p:bg", "p:bgPr"));
    return { background: behind(slide) ?? behind(layout) ?? behind(master), shapes: shapesOf(at(slide, "p:cSld", "p:spTree"), (b) => b) };
  });
  return { width: +(size?.at.cx ?? 12_192_000), height: +(size?.at.cy ?? 6_858_000), slides };
}
