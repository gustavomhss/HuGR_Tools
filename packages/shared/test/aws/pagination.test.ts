import { describe, it, expect } from "vitest";
import { resolveMaxPages } from "../../src/aws/pagination.js";

describe("resolveMaxPages", () => {
  it("returns default (10) when env is undefined", () => {
    expect(resolveMaxPages(undefined)).toBe(10);
  });

  it("returns default (10) when HUGR_MAX_PAGES is absent", () => {
    expect(resolveMaxPages({})).toBe(10);
  });

  it("returns the valid override value when within bounds", () => {
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "50" })).toBe(50);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "1" })).toBe(1);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "200" })).toBe(200);
  });

  it("returns default when value is below min (< 1)", () => {
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "0" })).toBe(10);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "-5" })).toBe(10);
  });

  it("returns default when value is above max (> 200)", () => {
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "201" })).toBe(10);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "9999" })).toBe(10);
  });

  it("returns default when value is non-numeric", () => {
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "abc" })).toBe(10);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "" })).toBe(10);
  });

  it("floors float values within range", () => {
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "7.9" })).toBe(7);
    expect(resolveMaxPages({ HUGR_MAX_PAGES: "100.4" })).toBe(100);
  });
});
