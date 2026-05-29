import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CircuitBreaker } from "../../src/datadog/circuitBreaker.js";
import { CIRCUIT_BREAKER_THRESHOLD, CIRCUIT_BREAKER_RESET_MS } from "../../src/constants.js";

describe("CircuitBreaker", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-29T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("starts in closed state", () => {
    const cb = new CircuitBreaker();
    expect(cb.getState("/v1/monitor")).toBe("closed");
    expect(cb.isOpen("/v1/monitor")).toBe(false);
  });

  it("stays closed below the failure threshold", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD - 1; i++) {
      cb.recordFailure("/v1/monitor");
    }
    expect(cb.getState("/v1/monitor")).toBe("closed");
    expect(cb.isOpen("/v1/monitor")).toBe(false);
  });

  it("opens at the failure threshold", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    expect(cb.getState("/v1/monitor")).toBe("open");
    expect(cb.isOpen("/v1/monitor")).toBe(true);
  });

  it("transitions to half_open after reset window", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    // Advance time past the reset window
    vi.setSystemTime(new Date(Date.now() + CIRCUIT_BREAKER_RESET_MS + 1));
    // isOpen() triggers canExecute() which mutates state to half_open
    expect(cb.isOpen("/v1/monitor")).toBe(false);
    expect(cb.getState("/v1/monitor")).toBe("half_open");
  });

  it("closes after a success in half_open state", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    vi.setSystemTime(new Date(Date.now() + CIRCUIT_BREAKER_RESET_MS + 1));
    // Allow probe (half_open), then record success
    cb.recordSuccess("/v1/monitor");
    expect(cb.getState("/v1/monitor")).toBe("closed");
  });

  it("reset() clears the circuit entry", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    expect(cb.isOpen("/v1/monitor")).toBe(true);
    cb.reset("/v1/monitor");
    expect(cb.getState("/v1/monitor")).toBe("closed");
  });

  it("resetAll() clears all circuits", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
      cb.recordFailure("/v2/spans");
    }
    cb.resetAll();
    expect(cb.isOpen("/v1/monitor")).toBe(false);
    expect(cb.isOpen("/v2/spans")).toBe(false);
  });

  it("tracks circuits independently per endpoint", () => {
    const cb = new CircuitBreaker();
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      cb.recordFailure("/v1/monitor");
    }
    expect(cb.isOpen("/v1/monitor")).toBe(true);
    expect(cb.isOpen("/v2/spans")).toBe(false);
  });
});
