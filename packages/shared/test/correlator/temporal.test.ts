import { describe, it, expect } from "vitest";
import {
  correlateByTimestamp,
  formatDeltaLabel,
  findTemporalCorrelations,
} from "../../src/correlator/temporal.js";
import type { TimestampedEvent } from "../../src/correlator/temporal.js";

const BASE_TIME = new Date("2026-05-29T00:00:00Z").getTime();

function makeEvent(type: string, offsetMs: number, description = "desc"): TimestampedEvent {
  return { timestamp: BASE_TIME + offsetMs, type, description };
}

describe("correlateByTimestamp", () => {
  it("returns empty correlations when secondary is empty", () => {
    const primary = [makeEvent("alert", 0)];
    const results = correlateByTimestamp(primary, []);
    expect(results).toHaveLength(1);
    expect(results[0]!.correlatedWith).toHaveLength(0);
  });

  it("correlates events within the default ±5min window", () => {
    const primary = [makeEvent("alert", 0)];
    const secondary = [makeEvent("deploy", 2 * 60 * 1000)]; // +2min — within window
    const results = correlateByTimestamp(primary, secondary, 5 * 60 * 1000);
    expect(results[0]!.correlatedWith).toHaveLength(1);
    expect(results[0]!.correlatedWith[0]!.event.type).toBe("deploy");
  });

  it("does not correlate events outside the window", () => {
    const primary = [makeEvent("alert", 0)];
    const secondary = [makeEvent("deploy", 10 * 60 * 1000)]; // +10min — outside ±5min
    const results = correlateByTimestamp(primary, secondary, 5 * 60 * 1000);
    expect(results[0]!.correlatedWith).toHaveLength(0);
  });

  it("sorts correlated events by absolute delta (closest first)", () => {
    const primary = [makeEvent("alert", 0)];
    const secondary = [
      makeEvent("deploy", 4 * 60 * 1000),  // +4min
      makeEvent("config", 1 * 60 * 1000),  // +1min — closer
    ];
    const results = correlateByTimestamp(primary, secondary, 5 * 60 * 1000);
    expect(results[0]!.correlatedWith[0]!.event.type).toBe("config");
    expect(results[0]!.correlatedWith[1]!.event.type).toBe("deploy");
  });

  it("includes deltaMs in correlated entry", () => {
    const primary = [makeEvent("alert", 0)];
    const secondary = [makeEvent("deploy", 2 * 60 * 1000)];
    const results = correlateByTimestamp(primary, secondary, 5 * 60 * 1000);
    expect(results[0]!.correlatedWith[0]!.deltaMs).toBe(2 * 60 * 1000);
  });
});

describe("formatDeltaLabel", () => {
  it("formats positive deltas under a minute in seconds", () => {
    expect(formatDeltaLabel("deploy", 45_000)).toBe("deploy +45s");
  });

  it("formats negative deltas under a minute in seconds", () => {
    expect(formatDeltaLabel("alert", -30_000)).toBe("alert -30s");
  });

  it("formats positive deltas >= 1 minute in minutes", () => {
    expect(formatDeltaLabel("deploy", 3 * 60_000)).toBe("deploy +3min");
  });

  it("formats negative deltas >= 1 minute in minutes", () => {
    expect(formatDeltaLabel("deploy", -5 * 60_000)).toBe("deploy -5min");
  });

  it("formats zero delta as +0s", () => {
    expect(formatDeltaLabel("event", 0)).toBe("event +0s");
  });
});

describe("findTemporalCorrelations", () => {
  it("returns empty array for a single event", () => {
    const result = findTemporalCorrelations([makeEvent("alert", 0)]);
    expect(result).toEqual([]);
  });

  it("finds correlation between events within the window", () => {
    const events = [
      makeEvent("alert", 0),
      makeEvent("deploy", 2 * 60 * 1000), // +2min
    ];
    const result = findTemporalCorrelations(events, 5 * 60 * 1000);
    expect(result.length).toBeGreaterThan(0);
  });

  it("returns empty for events outside the window", () => {
    const events = [
      makeEvent("alert", 0),
      makeEvent("deploy", 10 * 60 * 1000), // +10min — outside ±5min
    ];
    const result = findTemporalCorrelations(events, 5 * 60 * 1000);
    expect(result).toHaveLength(0);
  });
});
