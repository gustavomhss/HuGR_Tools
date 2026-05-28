import { describe, it, expect } from "vitest";
import {
  validateHint,
  validateHints,
  containsConclusion,
} from "../../src/correlator/hintFilter.js";

describe("validateHint", () => {
  it("accepts a factual hint", () => {
    expect(() => validateHint("3 deploys detected in the last 5 minutes")).not.toThrow();
  });

  it("accepts hints with numeric facts", () => {
    expect(() => validateHint("Error rate increased from 0.1% to 5.2%")).not.toThrow();
  });

  it("accepts hints describing observations without conclusions", () => {
    expect(() => validateHint("CPU usage spiked to 98% at 14:32 UTC")).not.toThrow();
  });

  it('rejects hints containing "caused by"', () => {
    expect(() => validateHint("The outage was caused by a bad deploy")).toThrow(
      /INV-S008.*caused by/,
    );
  });

  it('rejects hints containing "likely"', () => {
    expect(() => validateHint("This is likely a memory leak")).toThrow(
      /INV-S008.*likely/i,
    );
  });

  it('rejects hints containing "suggests"', () => {
    expect(() => validateHint("The pattern suggests a regression")).toThrow(
      /INV-S008.*suggests/i,
    );
  });

  it('rejects hints containing "probably"', () => {
    expect(() => validateHint("The service is probably overloaded")).toThrow(
      /INV-S008.*probably/i,
    );
  });

  it('rejects hints containing "may indicate"', () => {
    expect(() => validateHint("High latency may indicate a bottleneck")).toThrow(
      /INV-S008.*may indicate/i,
    );
  });

  it('rejects hints containing "appears to be"', () => {
    expect(() =>
      validateHint("The service appears to be degraded"),
    ).toThrow(/INV-S008.*appears to be/i);
  });

  it('rejects hints containing "seems like"', () => {
    expect(() => validateHint("It seems like the database is slow")).toThrow(
      /INV-S008.*seems like/i,
    );
  });

  it('rejects hints containing "caused" (standalone)', () => {
    expect(() => validateHint("This caused the outage")).toThrow(/INV-S008.*caused/i);
  });

  it('rejects hints containing "because"', () => {
    expect(() => validateHint("It failed because the config was wrong")).toThrow(/INV-S008.*because/i);
  });

  it('rejects hints containing "root cause"', () => {
    expect(() => validateHint("The root cause is a memory leak")).toThrow(/INV-S008.*root cause/i);
  });

  it('rejects hints containing "fault"', () => {
    expect(() => validateHint("This is the fault of the deploy")).toThrow(/INV-S008.*fault/i);
  });

  it('rejects hints containing "blame"', () => {
    expect(() => validateHint("We can blame the config change")).toThrow(/INV-S008.*blame/i);
  });

  it("is case-insensitive", () => {
    expect(() => validateHint("CAUSED BY a deploy")).toThrow(/INV-S008/);
    expect(() => validateHint("Likely a bug")).toThrow(/INV-S008/);
    expect(() => validateHint("SUGGESTS a problem")).toThrow(/INV-S008/);
    expect(() => validateHint("Probably broken")).toThrow(/INV-S008/);
    expect(() => validateHint("MAY INDICATE failure")).toThrow(/INV-S008/);
    expect(() => validateHint("Appears To Be down")).toThrow(/INV-S008/);
    expect(() => validateHint("Seems Like an issue")).toThrow(/INV-S008/);
    expect(() => validateHint("BECAUSE it broke")).toThrow(/INV-S008/);
    expect(() => validateHint("ROOT CAUSE identified")).toThrow(/INV-S008/);
    expect(() => validateHint("FAULT detected")).toThrow(/INV-S008/);
    expect(() => validateHint("BLAME the deploy")).toThrow(/INV-S008/);
  });

  it("provides guidance to rewrite as facts", () => {
    expect(() => validateHint("This was caused by X")).toThrow(
      /Rewrite to state facts only/,
    );
  });
});

describe("validateHints", () => {
  it("accepts an array of all valid hints", () => {
    expect(() =>
      validateHints([
        "3 deploys detected",
        "Error rate at 5%",
        "Response time 200ms",
      ]),
    ).not.toThrow();
  });

  it("accepts an empty array", () => {
    expect(() => validateHints([])).not.toThrow();
  });

  it("throws on the first invalid hint in the array", () => {
    expect(() =>
      validateHints([
        "3 deploys detected",
        "This was caused by a config change",
        "Error rate at 5%",
      ]),
    ).toThrow(/INV-S008.*caused by/i);
  });

  it("throws even if only one hint is invalid", () => {
    expect(() => validateHints(["Probably a timeout"])).toThrow(/INV-S008/);
  });
});

describe("containsConclusion", () => {
  it("returns true for text with 'caused by'", () => {
    expect(containsConclusion("It was caused by a deploy")).toBe(true);
  });

  it("returns true for text with 'likely'", () => {
    expect(containsConclusion("This is likely a memory issue")).toBe(true);
  });

  it("returns true for text with 'suggests'", () => {
    expect(containsConclusion("The data suggests a regression")).toBe(true);
  });

  it("returns true for text with 'probably'", () => {
    expect(containsConclusion("Server probably crashed")).toBe(true);
  });

  it("returns true for text with 'may indicate'", () => {
    expect(containsConclusion("This may indicate a leak")).toBe(true);
  });

  it("returns true for text with 'appears to be'", () => {
    expect(containsConclusion("Service appears to be down")).toBe(true);
  });

  it("returns true for text with 'seems like'", () => {
    expect(containsConclusion("It seems like a flaky test")).toBe(true);
  });

  it("returns false for clean factual text", () => {
    expect(containsConclusion("3 deploys in last 10 minutes")).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(containsConclusion("")).toBe(false);
  });

  it("returns true for text with 'caused' (standalone)", () => {
    expect(containsConclusion("This caused the outage")).toBe(true);
  });

  it("returns true for text with 'because'", () => {
    expect(containsConclusion("It failed because of X")).toBe(true);
  });

  it("returns true for text with 'root cause'", () => {
    expect(containsConclusion("The root cause is clear")).toBe(true);
  });

  it("returns true for text with 'fault'", () => {
    expect(containsConclusion("This is the fault of Y")).toBe(true);
  });

  it("returns true for text with 'blame'", () => {
    expect(containsConclusion("We blame the deploy")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(containsConclusion("CAUSED BY something")).toBe(true);
    expect(containsConclusion("Seems Like a problem")).toBe(true);
    expect(containsConclusion("BECAUSE of X")).toBe(true);
    expect(containsConclusion("ROOT CAUSE found")).toBe(true);
  });
});
