import { describe, it, expect } from "vitest";
import {
  correlateByTimestamp,
  formatDeltaLabel,
  findTemporalCorrelations,
  type TimestampedEvent,
} from "../../src/correlator/temporal.js";

// Default window from constants: 300_000 ms (5 min)
const FIVE_MIN_MS = 300_000;

function makeEvent(
  timestamp: number,
  type: string = "deploy",
  description: string = "test event",
): TimestampedEvent {
  return { timestamp, type, description };
}

describe("correlateByTimestamp", () => {
  it("correlates events within the +-5min window", () => {
    const base = Date.now();
    const primary = [makeEvent(base, "error", "500 spike")];
    const secondary = [
      makeEvent(base + 60_000, "deploy", "v1.2.3"), // +1min
      makeEvent(base - 120_000, "config", "flag change"), // -2min
    ];

    const results = correlateByTimestamp(primary, secondary);
    expect(results).toHaveLength(1);
    expect(results[0]!.correlatedWith).toHaveLength(2);
  });

  it("does not correlate events outside the window", () => {
    const base = Date.now();
    const primary = [makeEvent(base, "error")];
    const secondary = [
      makeEvent(base + FIVE_MIN_MS + 1, "deploy", "too far ahead"),
      makeEvent(base - FIVE_MIN_MS - 1, "config", "too far behind"),
    ];

    const results = correlateByTimestamp(primary, secondary);
    expect(results).toHaveLength(1);
    expect(results[0]!.correlatedWith).toHaveLength(0);
  });

  it("includes events exactly at the window boundary", () => {
    const base = Date.now();
    const primary = [makeEvent(base)];
    const secondary = [makeEvent(base + FIVE_MIN_MS, "deploy", "edge")];

    const results = correlateByTimestamp(primary, secondary);
    expect(results[0]!.correlatedWith).toHaveLength(1);
  });

  it("returns empty correlatedWith for empty secondary array", () => {
    const primary = [makeEvent(Date.now())];
    const results = correlateByTimestamp(primary, []);
    expect(results).toHaveLength(1);
    expect(results[0]!.correlatedWith).toHaveLength(0);
  });

  it("returns empty array for empty primary array", () => {
    const secondary = [makeEvent(Date.now())];
    const results = correlateByTimestamp([], secondary);
    expect(results).toHaveLength(0);
  });

  it("handles single event in both arrays", () => {
    const base = Date.now();
    const primary = [makeEvent(base)];
    const secondary = [makeEvent(base + 30_000, "deploy", "near")];

    const results = correlateByTimestamp(primary, secondary);
    expect(results).toHaveLength(1);
    expect(results[0]!.correlatedWith).toHaveLength(1);
    expect(results[0]!.correlatedWith[0]!.deltaMs).toBe(30_000);
  });

  it("sorts correlated events by absolute delta (closest first)", () => {
    const base = Date.now();
    const primary = [makeEvent(base)];
    const secondary = [
      makeEvent(base + 180_000, "deploy", "3min"), // 3 min
      makeEvent(base + 30_000, "config", "30s"), // 30 sec
      makeEvent(base - 120_000, "alert", "2min"), // 2 min
    ];

    const results = correlateByTimestamp(primary, secondary);
    const deltas = results[0]!.correlatedWith.map((c) => Math.abs(c.deltaMs));
    expect(deltas).toEqual([30_000, 120_000, 180_000]);
  });

  it("respects custom window size", () => {
    const base = Date.now();
    const primary = [makeEvent(base)];
    const secondary = [
      makeEvent(base + 10_000, "deploy", "10s"), // within 30s window
      makeEvent(base + 60_000, "config", "1min"), // outside 30s window
    ];

    const results = correlateByTimestamp(primary, secondary, 30_000);
    expect(results[0]!.correlatedWith).toHaveLength(1);
    expect(results[0]!.correlatedWith[0]!.event.description).toBe("10s");
  });
});

describe("formatDeltaLabel", () => {
  it("formats positive delta in seconds when < 60s", () => {
    expect(formatDeltaLabel("deploy", 30_000)).toBe("deploy +30s");
  });

  it("formats negative delta in seconds when < 60s", () => {
    expect(formatDeltaLabel("deploy", -45_000)).toBe("deploy -45s");
  });

  it("formats positive delta in minutes when >= 60s", () => {
    expect(formatDeltaLabel("config", 120_000)).toBe("config +2min");
  });

  it("formats negative delta in minutes when >= 60s", () => {
    expect(formatDeltaLabel("alert", -300_000)).toBe("alert -5min");
  });

  it("formats zero delta as +0s", () => {
    expect(formatDeltaLabel("deploy", 0)).toBe("deploy +0s");
  });

  it("rounds seconds", () => {
    // 1500ms → 2s (Math.round)
    expect(formatDeltaLabel("deploy", 1_500)).toBe("deploy +2s");
  });

  it("rounds minutes", () => {
    // 90_000ms → 90s → 2min (Math.round of 1.5)
    expect(formatDeltaLabel("deploy", 90_000)).toBe("deploy +2min");
  });
});

describe("findTemporalCorrelations", () => {
  it("finds pairs of events within window", () => {
    const base = Date.now();
    const events = [
      makeEvent(base, "deploy", "v1"),
      makeEvent(base + 60_000, "error", "500s"), // 1min after deploy
    ];

    const correlations = findTemporalCorrelations(events);
    expect(correlations).toHaveLength(1);
    expect(correlations[0]).toContain("error");
    expect(correlations[0]).toContain("deploy");
  });

  it("does not find pairs outside window", () => {
    const base = Date.now();
    const events = [
      makeEvent(base, "deploy"),
      makeEvent(base + FIVE_MIN_MS + 1, "error"),
    ];

    const correlations = findTemporalCorrelations(events);
    expect(correlations).toHaveLength(0);
  });

  it("returns empty array for empty events", () => {
    expect(findTemporalCorrelations([])).toHaveLength(0);
  });

  it("returns empty array for single event", () => {
    expect(findTemporalCorrelations([makeEvent(Date.now())])).toHaveLength(0);
  });

  it("respects custom window size", () => {
    const base = Date.now();
    const events = [
      makeEvent(base, "deploy"),
      makeEvent(base + 10_000, "error"), // 10s — within 15s window
      makeEvent(base + 60_000, "alert"), // 60s — outside 15s window
    ];

    const correlations = findTemporalCorrelations(events, 15_000);
    // Only deploy↔error should correlate, not deploy↔alert or error↔alert
    expect(correlations).toHaveLength(1);
  });

  it("finds multiple correlations for clustered events", () => {
    const base = Date.now();
    const events = [
      makeEvent(base, "deploy"),
      makeEvent(base + 30_000, "error"),
      makeEvent(base + 60_000, "alert"),
    ];

    // deploy↔error (30s), deploy↔alert (60s), error↔alert (30s) → 3 correlations
    const correlations = findTemporalCorrelations(events);
    expect(correlations).toHaveLength(3);
  });

  it("sorts events by timestamp before correlating", () => {
    const base = Date.now();
    // Provide events out of order
    const events = [
      makeEvent(base + 60_000, "alert", "second"),
      makeEvent(base, "deploy", "first"),
    ];

    const correlations = findTemporalCorrelations(events);
    expect(correlations).toHaveLength(1);
    // The correlation string should reference both event types
    expect(correlations[0]).toContain("alert");
    expect(correlations[0]).toContain("deploy");
  });
});
