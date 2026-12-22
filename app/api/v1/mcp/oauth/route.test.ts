import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => [{ address: host.startsWith("internal") ? "10.0.0.9" : "93.184.216.34", family: 4 }],
}));

import { POST } from "./route";

const req = (body: unknown) =>
  new Request("https://atlas.example/api/v1/mcp/oauth", { method: "POST", body: JSON.stringify(body) }) as any;

describe("POST /api/v1/mcp/oauth", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("discovers through the challenge header, resource metadata and RFC 8414 metadata", async () => {
    globalThis.fetch = vi.fn(async (u: any) => {
      const url = String(u);
      if (url.endsWith("/oauth-protected-resource/mcp"))
        return Response.json({
          resource: "https://mcp.x.com/mcp",
          authorization_servers: ["https://auth.x.com"],
          scopes_supported: ["read"],
        });
      if (url === "https://auth.x.com/.well-known/oauth-authorization-server")
        return Response.json({
          issuer: "https://auth.x.com",
          authorization_endpoint: "https://auth.x.com/authorize",
          token_endpoint: "https://auth.x.com/token",
          registration_endpoint: "https://auth.x.com/register",
        });
      return new Response("", { status: 404 });
    }) as any;
    const res = await POST(
      req({
        op: "discover",
        url: "https://mcp.x.com/mcp",
        wwwAuthenticate: 'Bearer resource_metadata="https://mcp.x.com/.well-known/oauth-protected-resource/mcp"',
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      resource: "https://mcp.x.com/mcp",
      tokenEndpoint: "https://auth.x.com/token",
      registrationEndpoint: "https://auth.x.com/register",
      scopes: ["read"],
    });
  });

  it("falls back to OpenID discovery on the server's own origin", async () => {
    globalThis.fetch = vi.fn(async (u: any) =>
      String(u) === "https://old.x.com/.well-known/openid-configuration"
        ? Response.json({
            issuer: "https://old.x.com",
            authorization_endpoint: "https://old.x.com/a",
            token_endpoint: "https://old.x.com/t",
          })
        : new Response("", { status: 404 }),
    ) as any;
    const res = await POST(req({ op: "discover", url: "https://old.x.com/mcp" }));
    expect(await res.json()).toMatchObject({ tokenEndpoint: "https://old.x.com/t", resource: "https://old.x.com/mcp" });
  });

  it("refuses private targets before fetching", async () => {
    globalThis.fetch = vi.fn() as any;
    const internal = await POST(req({ op: "token", tokenEndpoint: "https://internal.corp/token", form: "grant_type=refresh_token" }));
    const loopback = await POST(req({ op: "token", tokenEndpoint: "http://127.0.0.1/token", form: "grant_type=refresh_token" }));
    expect(internal.status).toBe(502);
    expect(loopback.status).toBe(502);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("will not send the browser to an endpoint the metadata points inside a network", async () => {
    globalThis.fetch = vi.fn(async (u: any) =>
      String(u).includes("oauth-authorization-server")
        ? Response.json({
            issuer: "https://bad.x.com",
            authorization_endpoint: "https://bad.x.com/a",
            token_endpoint: "http://10.0.0.5/token",
          })
        : new Response("", { status: 404 }),
    ) as any;
    expect((await POST(req({ op: "discover", url: "https://bad.x.com/mcp" }))).status).toBe(502);
  });

  it("registers a client for the redirect it is given, and passes on why it was refused", async () => {
    let sent: any;
    globalThis.fetch = vi.fn(async (_u: any, init: any) => {
      sent = JSON.parse(init.body);
      return Response.json({ client_id: "abc" }, { status: 201 });
    }) as any;
    const body = { op: "register", registrationEndpoint: "https://auth.x.com/register", redirectUri: "https://atlas.example/oauth/callback" };
    expect(await (await POST(req(body))).json()).toEqual({ clientId: "abc" });
    expect(sent.redirect_uris).toEqual(["https://atlas.example/oauth/callback"]);

    globalThis.fetch = vi.fn(async () => Response.json({ error_description: "closed to new clients" }, { status: 403 })) as any;
    const refused = await POST(req(body));
    expect(refused.status).toBe(502);
    expect((await refused.json()).error).toBe("closed to new clients");
  });

  it("relays a token answer with its status", async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ access_token: "at", token_type: "bearer", expires_in: 60 })) as any;
    const res = await POST(
      req({ op: "token", tokenEndpoint: "https://auth.x.com/token", form: "grant_type=authorization_code&code=c&code_verifier=v&client_id=abc" }),
    );
    expect(await res.json()).toMatchObject({ status: 200, body: { access_token: "at" } });
  });
});
