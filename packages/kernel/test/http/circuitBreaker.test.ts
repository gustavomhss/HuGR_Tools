import { describe, it, expect, vi, beforeEach } from "vitest";
import { CircuitBreaker } from "../../src/http/circuitBreaker.js";

describe("CircuitBreaker", () => {
  let cb: CircuitBreaker;

  beforeEach(() => {
    cb = new CircuitBreaker({ threshold: 3, resetMs: 1000 });
  });

  it("starts closed", () => {
    expect(cb.getState("ep")).toBe("closed");
    expect(cb.canExecute("ep")).toBe(true);
    expect(cb.isOpen("ep")).toBe(false);
  });

  it("opens after threshold failures", () => {
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    expect(cb.getState("ep")).toBe("closed");
    cb.recordFailure("ep"); // 3rd failure = threshold
    expect(cb.getState("ep")).toBe("open");
    expect(cb.isOpen("ep")).toBe(true);
  });

  it("rejects executions when open", () => {
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    expect(cb.canExecute("ep")).toBe(false);
  });

  it("transitions to half_open after resetMs", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    expect(cb.isOpen("ep")).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(cb.canExecute("ep")).toBe(true); // half_open
    expect(cb.getState("ep")).toBe("half_open");
    vi.useRealTimers();
  });

  it("closes on success after half_open", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    vi.advanceTimersByTime(1001);
    cb.canExecute("ep"); // triggers half_open
    cb.recordSuccess("ep");
    expect(cb.getState("ep")).toBe("closed");
    vi.useRealTimers();
  });

  it("resets a specific endpoint", () => {
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.recordFailure("ep");
    cb.reset("ep");
    expect(cb.getState("ep")).toBe("closed");
  });

  it("resetAll clears all circuits", () => {
    cb.recordFailure("ep1");
    cb.recordFailure("ep1");
    cb.recordFailure("ep1");
    cb.recordFailure("ep2");
    cb.recordFailure("ep2");
    cb.recordFailure("ep2");
    cb.resetAll();
    expect(cb.getState("ep1")).toBe("closed");
    expect(cb.getState("ep2")).toBe("closed");
  });

  it("tracks independent endpoints separately", () => {
    cb.recordFailure("ep1");
    cb.recordFailure("ep1");
    cb.recordFailure("ep1");
    expect(cb.isOpen("ep1")).toBe(true);
    expect(cb.isOpen("ep2")).toBe(false);
  });
});
