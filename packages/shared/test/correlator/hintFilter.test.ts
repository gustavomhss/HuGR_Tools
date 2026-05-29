import { describe, it, expect } from "vitest";
import {
  validateHint,
  validateHints,
  containsConclusion,
} from "../../src/correlator/hintFilter.js";

describe("validateHint", () => {
  it("does not throw for a factual hint", () => {
    expect(() =>
      validateHint("CPU usage rose to 95% at 14:32 UTC."),
    ).not.toThrow();
  });

  it("throws for a hint containing 'caused by'", () => {
    expect(() => validateHint("This was caused by the deploy.")).toThrow(
      "INV-S008 violation",
    );
  });

  it("throws for a hint containing 'root cause'", () => {
    expect(() => validateHint("The root cause is the DB.")).toThrow(
      "INV-S008 violation",
    );
  });

  it("throws for a hint containing 'likely'", () => {
    expect(() => validateHint("This is likely a memory leak.")).toThrow(
      "INV-S008 violation",
    );
  });

  it("throws for a hint containing 'probably'", () => {
    expect(() => validateHint("It probably failed because of the cache.")).toThrow(
      "INV-S008 violation",
    );
  });

  it("throws for a hint containing 'suggests'", () => {
    expect(() => validateHint("The data suggests a misconfiguration.")).toThrow(
      "INV-S008 violation",
    );
  });

  it("is case-insensitive for forbidden words", () => {
    expect(() => validateHint("This LIKELY failed.")).toThrow("INV-S008 violation");
  });
});

describe("validateHints", () => {
  it("validates all hints in an array", () => {
    expect(() =>
      validateHints([
        "Error rate increased at 14:00 UTC.",
        "Deploy happened at 13:58 UTC.",
      ]),
    ).not.toThrow();
  });

  it("throws on the first violating hint in the array", () => {
    expect(() =>
      validateHints([
        "Metric spiked at 14:00.",
        "This was caused by the rollout.",
      ]),
    ).toThrow("INV-S008 violation");
  });
});

describe("containsConclusion", () => {
  it("returns false for factual text", () => {
    expect(containsConclusion("Error rate: 5%")).toBe(false);
  });

  it("returns true for text with 'likely'", () => {
    expect(containsConclusion("This is likely the cause.")).toBe(true);
  });

  it("returns true for text with 'because'", () => {
    expect(containsConclusion("Failed because the DB was down.")).toBe(true);
  });
});
