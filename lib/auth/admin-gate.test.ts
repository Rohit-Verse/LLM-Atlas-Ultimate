import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { middleware } from "../../middleware";

const who: { user: { id: string } | null; role?: string; error?: unknown } = { user: null };
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: who.user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: who.error ? null : { role: who.role }, error: who.error ?? null }) }) }) }),
  }),
}));

const to = async (path: string) => {
  const r = await middleware(new NextRequest(`http://localhost${path}`));
  const at = r.headers.get("location");
  return at ? at.replace("http://localhost", "") : "let in";
};

describe("who gets in", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    Object.assign(who, { user: null, role: undefined, error: undefined });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lets anyone use the tools without an account", async () => {
    for (const p of ["/chat", "/code", "/models", "/projects"]) expect(await to(p)).toBe("let in");
  });
  it("sends a stranger from the admin pages to sign in", async () => {
    expect(await to("/admin")).toContain("/login?next=");
    expect(await to("/admin/anything")).toContain("/login?next=");
  });
  it("sends an ordinary account home, also when the role cannot be read", async () => {
    Object.assign(who, { user: { id: "u" }, role: "member" });
    expect(await to("/admin")).toBe("/chat");
    Object.assign(who, { role: "admin", error: new Error("no table") });
    expect(await to("/admin")).toBe("/chat");
  });
  it("lets an admin in", async () => {
    Object.assign(who, { user: { id: "u" }, role: "admin" });
    expect(await to("/admin")).toBe("let in");
  });
  it("has no admin pages at all where there are no accounts", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await to("/admin")).toBe("/chat");
  });
});
