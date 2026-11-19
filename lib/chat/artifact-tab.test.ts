import { describe, expect, it } from "vitest";
import {
  MAX_TABS,
  hasTabPayload,
  loadTabPayload,
  parseTabPayload,
  saveTabPayload,
  samePayload,
  tabIdFor,
  tabKey,
  tabUrl,
  type ArtifactTabPayload,
} from "./artifact-tab";
import { NAV_PROTOCOL, readNavMessage } from "./artifact-nav";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  quota = Infinity;
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    const used = [...this.map.entries()].reduce((n, [kk, vv]) => (kk === k ? n : n + vv.length), 0);
    if (used + v.length > this.quota) throw new DOMException("full", "QuotaExceededError");
    this.map.set(k, v);
  }
}

function payload(id: string, at: number, code = "<h1>hi</h1>"): ArtifactTabPayload {
  return {
    v: 1,
    id,
    title: "Site",
    entry: "index.html",
    files: [
      ["index.html", code],
      ["about.html", "<p>about</p>"],
    ],
    types: [
      ["index.html", "html"],
      ["about.html", "html"],
    ],
    lang: "html",
    artifactId: "art-1",
    updatedAt: at,
  };
}

describe("artifact tab hand-off", () => {
  it("round-trips the whole project through storage", () => {
    const s = new MemoryStorage();
    expect(saveTabPayload(payload("a", 1), s)).toBe(true);
    expect(loadTabPayload("a", s)).toEqual(payload("a", 1));
    expect(hasTabPayload("a", s)).toBe(true);
    expect(hasTabPayload("b", s)).toBe(false);
  });

  it("keeps only the most recent projects", () => {
    const s = new MemoryStorage();
    for (let i = 0; i < MAX_TABS + 3; i++) saveTabPayload(payload(`p${i}`, i), s);
    expect(s.length).toBe(MAX_TABS);
    expect(loadTabPayload("p0", s)).toBeNull();
    expect(loadTabPayload(`p${MAX_TABS + 2}`, s)).not.toBeNull();
  });

  it("makes room when the quota is hit, and reports a payload that cannot fit", () => {
    const s = new MemoryStorage();
    saveTabPayload(payload("old", 1, "x".repeat(400)), s);
    s.quota = 900;
    expect(saveTabPayload(payload("new", 2, "y".repeat(400)), s)).toBe(true);
    expect(loadTabPayload("old", s)).toBeNull();
    expect(saveTabPayload(payload("huge", 3, "z".repeat(5000)), s)).toBe(false);
  });

  it("rejects anything that is not a payload", () => {
    expect(parseTabPayload(null)).toBeNull();
    expect(parseTabPayload("not json")).toBeNull();
    expect(parseTabPayload(JSON.stringify({ v: 2 }))).toBeNull();
    expect(parseTabPayload(JSON.stringify({ ...payload("a", 1), types: [["a", "exe"]] }))).toBeNull();
    expect(parseTabPayload(JSON.stringify({ ...payload("a", 1), files: [["a", 1]] }))).toBeNull();
  });

  it("builds safe ids and URLs", () => {
    expect(tabIdFor("art_1-x")).toBe("art_1-x");
    expect(tabIdFor("a/b?c")).toBe("abc");
    expect(tabIdFor("").length).toBeGreaterThan(4);
    expect(tabKey("a")).toBe("atlas:artifact-tab:a");
    expect(tabUrl("a b")).toBe("/artifact/preview?id=a%20b");
  });

  it("compares payloads by content", () => {
    expect(samePayload(payload("a", 1), payload("a", 2))).toBe(true);
    expect(samePayload(payload("a", 1), payload("a", 1, "<h1>new</h1>"))).toBe(false);
  });
});

describe("readNavMessage", () => {
  it("accepts the two frame messages and nothing else", () => {
    expect(readNavMessage({ protocol: NAV_PROTOCOL, kind: "open", href: "about.html" })).toEqual({
      kind: "open",
      href: "about.html",
    });
    expect(
      readNavMessage({ protocol: NAV_PROTOCOL, kind: "location", hash: "#/x", title: "T", initial: true }),
    ).toEqual({ kind: "location", hash: "#/x", title: "T", initial: true });
    expect(readNavMessage({ protocol: "other", kind: "open", href: "x" })).toBeNull();
    expect(readNavMessage({ protocol: NAV_PROTOCOL, kind: "open", href: "" })).toBeNull();
    expect(readNavMessage({ protocol: NAV_PROTOCOL, kind: "open", href: "x".repeat(5000) })).toBeNull();
    expect(readNavMessage({ protocol: NAV_PROTOCOL, kind: "location", hash: "nohash" })).toBeNull();
    expect(readNavMessage({ protocol: NAV_PROTOCOL, kind: "eval", code: "x" })).toBeNull();
    expect(readNavMessage("string")).toBeNull();
  });
});
