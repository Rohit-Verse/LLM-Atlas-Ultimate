import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSupabaseServer, isSupabaseServerConfigured, serviceKey } from "./server";

describe("the database key", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it("takes a key with a line break or quotes round it", () => {
    expect(serviceKey(" eyJa.b-c.d_e\n")).toBe("eyJa.b-c.d_e");
    expect(serviceKey('"sb_secret_abc"')).toBe("sb_secret_abc");
  });

  it("takes nothing that cannot be sent", () => {
    for (const bad of ["", "  ", "••••••••", "eyJa.b.c\nCRON_SECRET=x", "NAME=eyJa.b.c", undefined]) {
      expect(serviceKey(bad ?? "")).toBeNull();
    }
  });
});

describe("a database that does not answer", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://db.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "eyJa.b.c");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ["is out of reach", () => Promise.reject(new TypeError("fetch failed"))],
    ["is starting up", () => Promise.resolve(new Response("{}", { status: 503 }))],
  ])("is asked once when it %s, and the caller goes on", async (_, answer) => {
    const fetch = vi.fn(answer);
    vi.stubGlobal("fetch", fetch);
    const began = performance.now();
    const { data, error } = await getSupabaseServer()!.from("catalog_snapshots").select("payload").limit(1).maybeSingle();
    expect(data).toBeNull();
    expect(error).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(performance.now() - began).toBeLessThan(900);
  });

  it("is not there at all with a key that is none", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "••••");
    expect(isSupabaseServerConfigured()).toBe(false);
    expect(getSupabaseServer()).toBeNull();
  });
});
