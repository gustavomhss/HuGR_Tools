// W15-OBS-FIX: Circuit breaker state transition sink events (F-OBS-HIGH-3).
// The CB now accepts an onStateChange callback and fires it on every state transition.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { CircuitBreaker } from "../../src/http/circuitBreaker.js";
import type { CbStateChangeEvent } from "../../src/http/circuitBreaker.js";

describe("FIX-3 (F-OBS-HIGH-3) — CircuitBreaker fires onStateChange on transitions", () => {
  let events: CbStateChangeEvent[];
  let cb: CircuitBreaker;

  beforeEach(() => {
    events = [];
    cb = new CircuitBreaker(
      { threshold: 3, resetMs: 1000 },
      (event) => { events.push(event); },
    );
  });

  it("emits cb_state_change event when circuit opens (closed → open)", () => {
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    // No event yet — below threshold
    expect(events.length).toBe(0);

    cb.recordFailure("ep"); // 3rd = threshold — opens
    expect(events.length).toBe(1);

    const event = events[0]!;
    expect(event.cb_name).toBe("ep");
    expect(event.from_state).toBe("closed");
    expect(event.to_state).toBe("open");
    expect(event.failure_count).toBe(3);
    expect(typeof event.timestamp).toBe("string");
    expect(event.timestamp.length).toBeGreaterThan(0);
  });

  it("emits cb_state_change event when circuit transitions open → half_open", () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep"); // opens
    events.length = 0; // clear the open event

    vi.advanceTimersByTime(1001);
    cb.canExecute("ep"); // triggers half_open
    expect(events.length).toBe(1);

    const event = events[0]!;
    expect(event.from_state).toBe("open");
    expect(event.to_state).toBe("half_open");
    expect(event.cb_name).toBe("ep");

    vi.useRealTimers();
  });

  it("emits cb_state_change event when circuit closes (half_open → closed)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep"); // opens
    vi.advanceTimersByTime(1001);
    cb.canExecute("ep"); // half_open
    events.length = 0; // clear previous events

    cb.recordSuccess("ep"); // closes
    expect(events.length).toBe(1);

    const event = events[0]!;
    expect(event.from_state).toBe("half_open");
    expect(event.to_state).toBe("closed");
    expect(event.failure_count).toBe(0);

    vi.useRealTimers();
  });

  it("does NOT emit when state does not change (same→same)", () => {
    // Multiple failures below threshold — no state change
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    expect(events.length).toBe(0);

    // Multiple successes while closed — no state change
    cb.recordSuccess("ep");
    cb.recordSuccess("ep");
    expect(events.length).toBe(0);
  });

  it("event includes a valid ISO timestamp", () => {
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep");

    expect(events.length).toBe(1);
    const ts = events[0]!.timestamp;
    const parsed = new Date(ts);
    expect(Number.isNaN(parsed.getTime())).toBe(false);
  });

  it("works without onStateChange callback (backwards compat — no throw)", () => {
    const silentCb = new CircuitBreaker({ threshold: 2, resetMs: 1000 });
    expect(() => {
      silentCb.recordFailure("ep");
      silentCb.recordFailure("ep"); // opens — no callback, must not throw
    }).not.toThrow();
    expect(silentCb.getState("ep")).toBe("open");
  });
});
