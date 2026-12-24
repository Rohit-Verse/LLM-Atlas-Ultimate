import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseOffThread } from "./parse-client";
import { parseBuffer, textOf } from "./parse-core";

const bytes = (...b: number[]) => new Uint8Array(b).buffer as ArrayBuffer;
const utf8 = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const workbook = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x", "y"], [1, 2]]), "Data");
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
};

describe("office files", () => {
  it("say what every sheet of a workbook holds", async () => {
    expect(await parseBuffer("xlsx", workbook())).toBe("# Data\nx,y\n1,2");
  });

  it("are read on the page where there is no worker", async () => {
    expect(typeof Worker).toBe("undefined");
    expect(await parseOffThread("xlsx", workbook())).toBe("# Data\nx,y\n1,2");
  });

  it("say what is on each slide, in the order they are shown", async () => {
    const slide = (...lines: string[]) => strToU8(`<p:sld>${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join("")}</p:sld>`);
    const deck = zipSync({
      "ppt/presentation.xml": strToU8('<p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>'),
      "ppt/_rels/presentation.xml.rels": strToU8('<Relationship Id="rId2" Type="x/slide" Target="slides/slide1.xml"/><Relationship Target="slides/slide2.xml" Id="rId3"/>'),
      "ppt/slides/slide1.xml": slide("Costs &amp; risks", "Rent"),
      "ppt/slides/slide2.xml": slide("Welcome", "", "It&#8217;s a plan"),
    });
    expect(await parseBuffer("pptx", deck.slice().buffer as ArrayBuffer)).toBe("# Slide 1\nWelcome\nIt\u2019s a plan\n\n# Slide 2\nCosts & risks\nRent");
  });
});

describe("the text of a file", () => {
  it("is what it says, byte for byte", () => {
    expect(textOf(utf8('name,"a, b"\nÖl,1\n'))).toBe('name,"a, b"\nÖl,1\n');
    expect(textOf(utf8("\ufeffa;b"))).toBe("a;b");
  });

  it("is found in the encodings Windows writes", () => {
    expect(textOf(bytes(0xd6, 0x6c, 0x3b, 0x31))).toBe("Öl;1");
    expect(textOf(bytes(0xff, 0xfe, 0x41, 0x00, 0x42, 0x00))).toBe("AB");
  });

  it("is nothing for an archive or a sound", () => {
    expect(textOf(bytes(0x50, 0x4b, 3, 4, 0, 0, 8, 0))).toBeNull();
  });
});
