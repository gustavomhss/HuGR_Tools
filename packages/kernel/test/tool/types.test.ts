import { describe, it, expect } from "vitest";
import type { ToolModule } from "../../src/tool/types.js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// ToolModule.required_scope — optional field contract tests
// ---------------------------------------------------------------------------

describe("ToolModule.required_scope", () => {
  it("is optional — a tool without required_scope is type-compatible", () => {
    const tool: ToolModule = {
      name: "my_tool",
      description: "A tool without required_scope",
      schema: z.object({ x: z.string() }),
      handler: async () => ({ content: "ok" }),
    };
    expect(tool.required_scope).toBeUndefined();
  });

  it("accepts an array of strings", () => {
    const scopes = [
      "hugr:toolkits:read",
      "hugr:toolkits:provider:cloudflare",
      "hugr:toolkits:premium",
    ];
    const tool: ToolModule = {
      name: "cf_tool",
      description: "A cloudflare premium tool",
      schema: z.object({}),
      premium: true,
      required_scope: scopes,
      handler: async () => ({ content: "ok" }),
    };
    expect(tool.required_scope).toEqual(scopes);
    expect(tool.required_scope).toHaveLength(3);
  });

  it("accepts an empty array", () => {
    const tool: ToolModule = {
      name: "no_scope_tool",
      description: "A tool with empty scope list",
      schema: z.object({}),
      required_scope: [],
      handler: async () => ({ content: "ok" }),
    };
    expect(tool.required_scope).toEqual([]);
  });

  it("does not interfere with existing optional fields (tags, premium)", () => {
    const tool: ToolModule = {
      name: "full_tool",
      description: "All optional fields set",
      schema: z.object({ q: z.string() }),
      tags: ["audit", "security"],
      premium: false,
      required_scope: ["hugr:toolkits:read", "hugr:toolkits:provider:aws"],
      handler: async () => ({ content: "ok" }),
    };
    expect(tool.tags).toEqual(["audit", "security"]);
    expect(tool.premium).toBe(false);
    expect(tool.required_scope).toContain("hugr:toolkits:provider:aws");
  });

  it("existing ToolModule shape is backward-compatible (no required_scope)", () => {
    // This validates that the old shape still satisfies the interface with no required_scope
    const oldShapeTool: ToolModule = {
      name: "old_tool",
      description: "Legacy tool",
      schema: z.object({}),
      handler: async () => ({ content: "legacy" }),
    };
    // Should compile and run fine
    expect("required_scope" in oldShapeTool).toBe(false);
  });
});
