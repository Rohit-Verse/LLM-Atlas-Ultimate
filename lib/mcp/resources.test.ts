import { describe, expect, it } from "vitest";
import {
  RESOURCE_TOOL,
  flattenPrompt,
  flattenResource,
  promptsGetRequest,
  resourcesReadRequest,
  withResourceTool,
} from "./resources";
import type { McpTool } from "./protocol";

const tool = (name: string): McpTool => ({ name, description: "", inputSchema: { type: "object" } });

describe("resources", () => {
  it("adds one read tool listing the resources, unless the server has its own", () => {
    const out = withResourceTool([tool("search")], [{ uri: "file:///a.md", name: "Readme" }]);
    expect(out.map((t) => t.name)).toEqual(["search", RESOURCE_TOOL]);
    expect(out[1].description).toContain("Readme: file:///a.md");
    expect(out[1].annotations?.readOnlyHint).toBe(true);
    expect(withResourceTool([tool(RESOURCE_TOOL)], [{ uri: "x", name: "x" }])).toHaveLength(1);
    expect(withResourceTool([tool("search")], [])).toHaveLength(1);
  });

  it("reads text, and names binary parts instead of inlining them", () => {
    expect(
      flattenResource({ contents: [{ uri: "a", text: "hello" }, { uri: "b", mimeType: "image/png", blob: "AAAA" }] }),
    ).toBe("hello\n\n[binary image/png omitted: 3 bytes]");
    expect(flattenResource({ contents: [] })).toBe("The resource was empty.");
  });

  it("builds the JSON-RPC requests", () => {
    expect(resourcesReadRequest("file:///a")).toMatchObject({ method: "resources/read", params: { uri: "file:///a" } });
    expect(promptsGetRequest("review", { lang: "go" })).toMatchObject({
      method: "prompts/get",
      params: { name: "review", arguments: { lang: "go" } },
    });
  });
});

describe("prompts", () => {
  it("joins a prompt's text messages", () => {
    expect(
      flattenPrompt({
        messages: [
          { role: "user", content: { type: "text", text: "Review this Go code." } },
          { role: "user", content: { type: "image" } },
          { role: "user", content: { type: "text", text: "Focus on errors." } },
        ],
      }),
    ).toBe("Review this Go code.\n\nFocus on errors.");
  });
});
