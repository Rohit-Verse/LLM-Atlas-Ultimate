import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseBuffer } from "./parse-core";
import { parseOffThread } from "./parse-client";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("office parsing", () => {
  it("turns CSV into tab-separated rows", async () => {
    expect(await parseBuffer("csv", enc("a,b\n1,2\n\n"))).toBe("a\tb\n1\t2");
  });

  it("reads every sheet of a workbook", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["x", "y"], [1, 2]]), "Data");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    expect(await parseBuffer("xlsx", buf)).toBe("# Data\nx,y\n1,2");
  });

  it("falls back to the main thread where there is no worker", async () => {
    expect(typeof Worker).toBe("undefined");
    expect(await parseOffThread("csv", enc("p,q"))).toBe("p\tq");
  });
});
