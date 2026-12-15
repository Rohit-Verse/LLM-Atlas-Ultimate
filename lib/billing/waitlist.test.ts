import { describe, expect, it } from "vitest";
import { createMemoryWaitlistStore, joinWaitlist, parseWaitlistEntry } from "./waitlist";

const on = { enabled: true };

describe("parseWaitlistEntry", () => {
  it("normalises email and defaults interval and currency", () => {
    const r = parseWaitlistEntry({ email: "  Ada@Example.COM ", planId: "pro" });
    expect(r).toEqual({ ok: true, entry: { email: "ada@example.com", planId: "pro", interval: "month", currency: "USD" } });
  });

  it("keeps a valid interval and currency", () => {
    const r = parseWaitlistEntry({ email: "a@b.in", planId: "max", interval: "year", currency: "INR" });
    expect(r.ok && r.entry).toMatchObject({ interval: "year", currency: "INR" });
  });

  it.each([null, "x", {}, { email: "nope", planId: "pro" }, { email: "a@b", planId: "pro" }, { email: `${"a".repeat(250)}@b.co`, planId: "pro" }])(
    "rejects a bad email: %j",
    (raw) => {
      expect(parseWaitlistEntry(raw).ok).toBe(false);
    },
  );

  it("rejects the free plan and unknown plans", () => {
    expect(parseWaitlistEntry({ email: "a@b.co", planId: "free" })).toEqual({ ok: false, error: "Unknown paid plan" });
    expect(parseWaitlistEntry({ email: "a@b.co", planId: "enterprise" }).ok).toBe(false);
  });
});

describe("joinWaitlist", () => {
  it("404s when the pricing page is off", async () => {
    const r = await joinWaitlist({ email: "a@b.co", planId: "pro" }, createMemoryWaitlistStore(), { enabled: false });
    expect(r.status).toBe(404);
  });

  it("validates before touching storage", async () => {
    expect((await joinWaitlist({ email: "bad" }, null, on)).status).toBe(400);
  });

  it("503s with no store rather than pretending to save", async () => {
    const r = await joinWaitlist({ email: "a@b.co", planId: "pro" }, null, on);
    expect(r.status).toBe(503);
  });

  it("stores one row per email, updated by a later signup", async () => {
    const store = createMemoryWaitlistStore();
    expect((await joinWaitlist({ email: "a@b.co", planId: "starter" }, store, on)).status).toBe(200);
    expect((await joinWaitlist({ email: "A@b.co", planId: "pro", interval: "year" }, store, on)).status).toBe(200);
    expect(store.rows.size).toBe(1);
    expect(store.rows.get("a@b.co")).toMatchObject({ planId: "pro", interval: "year" });
  });

  it("503s instead of throwing when the store fails", async () => {
    const r = await joinWaitlist({ email: "a@b.co", planId: "pro" }, { add: () => Promise.reject(new Error("down")) }, on);
    expect(r.status).toBe(503);
  });
});
