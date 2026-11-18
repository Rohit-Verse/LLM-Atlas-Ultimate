import { describe, expect, it } from "vitest";
import {
  authServerMetadataCandidates,
  defaultAuthServer,
  parseAuthServerMetadata,
  parseResourceMetadata,
  parseTokenResponse,
  protectedResourceCandidates,
  registrationRequest,
  resourceMetadataUrlFrom,
} from "./oauth-meta";

describe("discovery URLs", () => {
  it("reads resource_metadata from WWW-Authenticate, quoted or not", () => {
    expect(
      resourceMetadataUrlFrom('Bearer realm="mcp", resource_metadata="https://s.example/.well-known/oauth-protected-resource"'),
    ).toBe("https://s.example/.well-known/oauth-protected-resource");
    expect(resourceMetadataUrlFrom("Bearer resource_metadata=https://s.example/m")).toBe("https://s.example/m");
    expect(resourceMetadataUrlFrom("Bearer")).toBeUndefined();
  });

  it("tries the path-specific protected-resource document first", () => {
    expect(protectedResourceCandidates("https://s.example/v1/mcp/")).toEqual([
      "https://s.example/.well-known/oauth-protected-resource/v1/mcp",
      "https://s.example/.well-known/oauth-protected-resource",
    ]);
    expect(protectedResourceCandidates("https://s.example")).toEqual([
      "https://s.example/.well-known/oauth-protected-resource",
    ]);
  });

  it("inserts the well-known segment for an issuer with a path (RFC 8414)", () => {
    expect(authServerMetadataCandidates("https://auth.example/tenant1")).toEqual([
      "https://auth.example/.well-known/oauth-authorization-server/tenant1",
      "https://auth.example/.well-known/openid-configuration/tenant1",
      "https://auth.example/tenant1/.well-known/openid-configuration",
    ]);
    expect(authServerMetadataCandidates("https://auth.example/")).toEqual([
      "https://auth.example/.well-known/oauth-authorization-server",
      "https://auth.example/.well-known/openid-configuration",
    ]);
  });

  it("falls back to the 2025-03-26 default endpoints", () => {
    expect(defaultAuthServer("https://s.example/mcp")).toEqual({
      authorizationEndpoint: "https://s.example/authorize",
      tokenEndpoint: "https://s.example/token",
      registrationEndpoint: "https://s.example/register",
    });
  });
});

describe("metadata parsing", () => {
  it("takes the first authorization server", () => {
    expect(
      parseResourceMetadata({ resource: "https://s.example/mcp", authorization_servers: ["https://a", "https://b"] }),
    ).toEqual({ resource: "https://s.example/mcp", authorizationServer: "https://a", scopes: undefined });
    expect(parseResourceMetadata({ authorization_servers: [] })).toBeNull();
  });

  it("refuses a server that does not support S256", () => {
    const base = { authorization_endpoint: "https://a/authorize", token_endpoint: "https://a/token" };
    expect(parseAuthServerMetadata({ ...base, code_challenge_methods_supported: ["plain"] })).toHaveProperty("error");
    expect(parseAuthServerMetadata({ ...base, code_challenge_methods_supported: ["S256"] })).toMatchObject({
      tokenEndpoint: "https://a/token",
    });
    expect(parseAuthServerMetadata({ issuer: "x" })).toHaveProperty("error");
  });

  it("turns expires_in into an absolute expiry, and relays an OAuth error", () => {
    expect(parseTokenResponse({ access_token: "t", refresh_token: "r", expires_in: 60 }, 1000)).toEqual({
      accessToken: "t",
      refreshToken: "r",
      expiresAt: 61_000,
    });
    expect(parseTokenResponse({ error: "invalid_grant", error_description: "Code expired" })).toEqual({
      error: "Code expired",
    });
  });

  it("registers as a public client using PKCE", () => {
    expect(registrationRequest("https://atlas/oauth/callback")).toMatchObject({
      redirect_uris: ["https://atlas/oauth/callback"],
      token_endpoint_auth_method: "none",
    });
  });
});
