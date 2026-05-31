// W15-OBS-FIX: Shared CircuitBreaker state transition sink events (F-OBS-HIGH-3).

import { describe, it, expect, vi, afterEach } from "vitest";
import { CircuitBreaker } from "../../src/datadog/circuitBreaker.js";
import type { CbStateChangeEvent } from "../../src/datadog/circuitBreaker.js";
import { CIRCUIT_BREAKER_THRESHOLD, CIRCUIT_BREAKER_RESET_MS } from "../../src/constants.js";

describe("FIX-3 (F-OBS-HIGH-3) — shared CircuitBreaker fires onStateChange on transitions", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("emits a CbStateChangeEvent when circuit opens (closed → open)", () => {
    const events: CbStateChangeEvent[] = [];
    const cb = new CircuitBreaker((event) => { events.push(event); });

    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD - 1; i++) {
      cb.recordFailure("/v1/monitor");
    }
    expect(events.length).toBe(0); // below threshold, no event

    cb.recordFailure("/v1/monitor"); // threshold — opens
    expect(events.length).toBe(1);
    expect(events[0]!.from_state).toBe("closed");
    expect(events[0]!.to_state).toBe("open");
    expect(events[0]!.cb_name).toBe("/v1/monitor");
    expect(events[0]!.failure_count).toBe(CIRCUIT_BREAKER_THRESHOLD);
  });

  it("emits a CbStateChangeEvent when circuit transitions open → half_open via canExecute", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-31T00:00:00Z"));

    const events: CbStateChangeEvent[] = [];
    const cb = new CircuitBreaker((event) => { events.push(event); });

    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    events.length = 0; // clear open event

    vi.setSystemTime(new Date(Date.now() + CIRCUIT_BREAKER_RESET_MS + 1));
    cb.canExecute("/v1/monitor"); // triggers half_open transition

    expect(events.length).toBe(1);
    expect(events[0]!.from_state).toBe("open");
    expect(events[0]!.to_state).toBe("half_open");
  });

  it("emits a CbStateChangeEvent when circuit closes after success in half_open", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-31T00:00:00Z"));

    const events: CbStateChangeEvent[] = [];
    const cb = new CircuitBreaker((event) => { events.push(event); });

    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    vi.setSystemTime(new Date(Date.now() + CIRCUIT_BREAKER_RESET_MS + 1));
    cb.canExecute("/v1/monitor"); // half_open
    events.length = 0;

    cb.recordSuccess("/v1/monitor");
    expect(events.length).toBe(1);
    expect(events[0]!.from_state).toBe("half_open");
    expect(events[0]!.to_state).toBe("closed");
    expect(events[0]!.failure_count).toBe(0);
  });

  it("CbStateChangeEvent has a valid ISO timestamp", () => {
    const events: CbStateChangeEvent[] = [];
    const cb = new CircuitBreaker((event) => { events.push(event); });

    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }

    expect(events.length).toBe(1);
    const ts = events[0]!.timestamp;
    const parsed = new Date(ts);
    expect(Number.isNaN(parsed.getTime())).toBe(false);
  });

  it("CircuitBreaker without callback is backwards-compatible (no throw)", () => {
    const cb = new CircuitBreaker(); // no callback
    expect(() => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/monitor");
      }
    }).not.toThrow();
    expect(cb.getState("/v1/monitor")).toBe("open");
  });

  it("getState() lazy half_open also emits transition event", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-31T00:00:00Z"));

    const events: CbStateChangeEvent[] = [];
    const cb = new CircuitBreaker((event) => { events.push(event); });

    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    events.length = 0; // clear open event

    vi.setSystemTime(new Date(Date.now() + CIRCUIT_BREAKER_RESET_MS + 1));
    // Call getState() only — not canExecute() — lazy transition
    const state = cb.getState("/v1/monitor");
    expect(state).toBe("half_open");
    expect(events.length).toBe(1);
    expect(events[0]!.to_state).toBe("half_open");
  });
});
