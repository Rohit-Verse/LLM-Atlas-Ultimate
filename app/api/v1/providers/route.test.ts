import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ loaded: false }));
vi.mock("@/lib/catalog/store", () => ({ getCatalogSnapshot: async () => void (state.loaded = true) }));
vi.mock("@/lib/catalog/defaults", () => ({ servableModelId: () => (state.loaded ? "a-free-model" : undefined) }));

import { GET } from "./route";

describe("GET /api/v1/providers", () => {
  it("answers from the current model list on a server that has just started", async () => {
    expect(await (await GET()).json()).toMatchObject({ freeReady: true });
  });
});
