import { describe, it, expect } from "vitest";
import { SAFETY_ANNOTATIONS, TOOL_DESCRIPTIONS } from "../../src/tools/descriptions.js";

describe("Safety Annotations (INV-S001)", () => {
  it("readOnlyHint is true", () => {
    expect(SAFETY_ANNOTATIONS.readOnlyHint).toBe(true);
  });

  it("destructiveHint is false", () => {
    expect(SAFETY_ANNOTATIONS.destructiveHint).toBe(false);
  });

  it("idempotentHint is true", () => {
    expect(SAFETY_ANNOTATIONS.idempotentHint).toBe(true);
  });

  it("openWorldHint is true", () => {
    expect(SAFETY_ANNOTATIONS.openWorldHint).toBe(true);
  });
});

describe("Tool Descriptions (G7 — 400+ chars)", () => {
  const toolNames = Object.keys(TOOL_DESCRIPTIONS) as Array<keyof typeof TOOL_DESCRIPTIONS>;

  it("has exactly 15 tool descriptions", () => {
    expect(toolNames.length).toBe(15);
  });

  for (const name of Object.keys(TOOL_DESCRIPTIONS) as Array<keyof typeof TOOL_DESCRIPTIONS>) {
    it(`${name} description is at least 400 characters`, () => {
      expect(TOOL_DESCRIPTIONS[name].length).toBeGreaterThanOrEqual(400);
    });
  }

  for (const name of Object.keys(TOOL_DESCRIPTIONS) as Array<keyof typeof TOOL_DESCRIPTIONS>) {
    it(`${name} description has USE/DO NOT USE sections`, () => {
      expect(TOOL_DESCRIPTIONS[name]).toContain("USE this tool when");
      expect(TOOL_DESCRIPTIONS[name]).toContain("DO NOT USE this tool when");
    });
  }
});
