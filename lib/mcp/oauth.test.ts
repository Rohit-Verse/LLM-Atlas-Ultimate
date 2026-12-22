import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import {
  connectorRefreshToken,
  connectorToken,
  getConnector,
  resetConnectorDb,
  saveConnector,
  updateConnector,
  type Connector,
} from "./registry";
import { resetMasterKeyCache } from "@/lib/crypto/secret-box";
import { resetIncognito } from "@/lib/chat/incognito";
import { finishSignIn, freshToken, signOut, startSignIn } from "./oauth";

/** A localStorage and a window.location good enough for the flow. */
function fakeBrowser() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal("window", { location: { origin: "https://atlas.test" } });
  return store;
}

/** The Atlas sign-in route, answering like a well-behaved MCP sign-in server. */
function fakeRoute() {
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push(body);
      const json =
        body.op === "discover"
          ? {
              authorizationEndpoint: "https://auth.test/authorize",
              tokenEndpoint: "https://auth.test/token",
              registrationEndpoint: "https://auth.test/register",
              resource: "https://mcp.test/mcp",
              scopes: ["read"],
            }
          : body.op === "register"
            ? { clientId: "client-123" }
            : {
                status: 200,
                body: String(body.form).includes("grant_type=refresh_token")
                  ? { access_token: "access-2", expires_in: 3600 }
                  : { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 },
              };
      return new Response(JSON.stringify(json), { status: 200 });
    }),
  );
  return calls;
}

let connector: Connector;

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetConnectorDb();
  resetMasterKeyCache();
  resetIncognito();
  fakeBrowser();
  const saved = await saveConnector({ name: "Tracker", url: "https://mcp.test/mcp" });
  if ("error" in saved) throw new Error(saved.error);
  connector = saved;
});
afterEach(() => vi.unstubAllGlobals());

describe("connector sign-in", () => {
  it("discovers, registers, and sends the browser to a PKCE sign-in for this connector", async () => {
    const calls = fakeRoute();
    const started = await startSignIn(connector, 'Bearer resource_metadata="https://mcp.test/.well-known/x"');
    if ("error" in started) throw new Error(started.error);
    const url = new URL(started.url);
    expect(url.origin + url.pathname).toBe("https://auth.test/authorize");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("resource")).toBe("https://mcp.test/mcp");
    expect(url.searchParams.get("redirect_uri")).toBe("https://atlas.test/oauth/callback");
    expect(calls[0]).toMatchObject({ op: "discover", wwwAuthenticate: expect.stringContaining("resource_metadata") });
    expect((await getConnector(connector.id))?.oauth?.tokenEndpoint).toBe("https://auth.test/token");
  });

  it("finishes: exchanges the code with the verifier and seals the tokens", async () => {
    const calls = fakeRoute();
    const started = await startSignIn(connector);
    if ("error" in started) throw new Error(started.error);
    const state = new URL(started.url).searchParams.get("state")!;
    const done = await finishSignIn(`https://atlas.test/oauth/callback?code=abc&state=${state}`);
    expect(done).toEqual({ connectorId: connector.id });
    const form = new URLSearchParams(String(calls.at(-1)!.form));
    expect(form.get("code")).toBe("abc");
    expect(form.get("code_verifier")).toBeTruthy();
    expect(await connectorToken(connector.id)).toBe("access-1");
    expect(await connectorRefreshToken(connector.id)).toBe("refresh-1");
  });

  it("refuses a callback it did not start, and a state used twice", async () => {
    fakeRoute();
    expect(await finishSignIn("https://atlas.test/oauth/callback?code=abc&state=forged")).toHaveProperty("error");
    const started = await startSignIn(connector);
    if ("error" in started) throw new Error(started.error);
    const state = new URL(started.url).searchParams.get("state")!;
    const cb = `https://atlas.test/oauth/callback?code=abc&state=${state}`;
    expect(await finishSignIn(cb)).toEqual({ connectorId: connector.id });
    expect(await finishSignIn(cb)).toHaveProperty("error");
  });

  it("relays a refusal from the sign-in page", async () => {
    fakeRoute();
    const started = await startSignIn(connector);
    if ("error" in started) throw new Error(started.error);
    const state = new URL(started.url).searchParams.get("state")!;
    expect(
      await finishSignIn(`https://atlas.test/oauth/callback?error=access_denied&error_description=Denied&state=${state}`),
    ).toEqual({ error: "Denied" });
  });

  it("refreshes an expired token before using it, and signs out cleanly", async () => {
    fakeRoute();
    const started = await startSignIn(connector);
    if ("error" in started) throw new Error(started.error);
    const state = new URL(started.url).searchParams.get("state")!;
    await finishSignIn(`https://atlas.test/oauth/callback?code=abc&state=${state}`);
    await updateConnector(connector.id, { expiresAt: Date.now() - 1000 });
    expect(await freshToken((await getConnector(connector.id))!)).toBe("access-2");
    // The refresh token was not rotated, so the old one is kept.
    expect(await connectorRefreshToken(connector.id)).toBe("refresh-1");
    await signOut((await getConnector(connector.id))!);
    expect(await connectorToken(connector.id)).toBeUndefined();
    expect((await getConnector(connector.id))?.tools).toEqual([]);
  });
});
