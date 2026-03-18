import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CircuitBreaker } from "./circuitBreaker.js";

describe("CircuitBreaker", () => {
  let cb: CircuitBreaker;

  beforeEach(() => {
    cb = new CircuitBreaker();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts in closed state (all requests allowed)", () => {
    expect(cb.getState("/zones")).toBe("closed");
    expect(cb.isOpen("/zones")).toBe(false);
    expect(cb.canExecute("/zones")).toBe(true);
  });

  it("stays closed after fewer failures than threshold", () => {
    for (let i = 0; i < 4; i++) {
      cb.recordFailure("/zones");
    }
    // Threshold is 5, so 4 failures = still closed
    expect(cb.getState("/zones")).toBe("closed");
    expect(cb.isOpen("/zones")).toBe(false);
  });

  it("opens after reaching failure threshold", () => {
    for (let i = 0; i < 5; i++) {
      cb.recordFailure("/zones");
    }
    expect(cb.getState("/zones")).toBe("open");
    expect(cb.isOpen("/zones")).toBe(true);
    expect(cb.canExecute("/zones")).toBe(false);
  });

  it("transitions to half_open after reset timeout", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    expect(cb.getState("/zones")).toBe("open");

    // Advance time past reset window (60s)
    vi.advanceTimersByTime(60_001);

    // canExecute triggers half_open transition
    expect(cb.canExecute("/zones")).toBe(true);
    expect(cb.getState("/zones")).toBe("half_open");
  });

  it("closes after successful probe in half_open", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    vi.advanceTimersByTime(60_001);
    cb.canExecute("/zones"); // triggers half_open

    cb.recordSuccess("/zones");
    expect(cb.getState("/zones")).toBe("closed");
    expect(cb.isOpen("/zones")).toBe(false);
  });

  it("re-opens after failed probe in half_open", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    vi.advanceTimersByTime(60_001);
    cb.canExecute("/zones"); // triggers half_open

    cb.recordFailure("/zones"); // failures now 6 >= threshold
    expect(cb.getState("/zones")).toBe("open");
    expect(cb.isOpen("/zones")).toBe(true);
  });

  it("isolates state per endpoint", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    expect(cb.isOpen("/zones")).toBe(true);
    expect(cb.isOpen("/accounts")).toBe(false); // different endpoint
  });

  it("reset clears single endpoint", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    cb.reset("/zones");
    expect(cb.getState("/zones")).toBe("closed");
  });

  it("resetAll clears all endpoints", () => {
    for (let i = 0; i < 5; i++) cb.recordFailure("/zones");
    for (let i = 0; i < 5; i++) cb.recordFailure("/accounts");
    cb.resetAll();
    expect(cb.getState("/zones")).toBe("closed");
    expect(cb.getState("/accounts")).toBe("closed");
  });
});
