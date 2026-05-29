// Tests for F8 — shared CircuitBreaker across DatadogClient instances.
// Before the fix, each new DatadogClient() created its own CircuitBreaker,
// so failures in one request were invisible to subsequent requests.

import { describe, it, expect, vi, afterEach } from "vitest";
import { CircuitBreaker, sharedCircuitBreaker } from "../../src/datadog/circuitBreaker.js";
import { DatadogClient } from "../../src/index.js";
import { CIRCUIT_BREAKER_THRESHOLD } from "../../src/constants.js";

const VALID_API_KEY = "a".repeat(32);
const VALID_APP_KEY = "b".repeat(40);

afterEach(() => {
  // Reset the shared breaker after each test to avoid cross-test state.
  sharedCircuitBreaker.resetAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── F8 — Shared CB across instances ──────────────────────────────────────────

describe("F8 — DatadogClient instances share the default CircuitBreaker", () => {
  it("two DatadogClient instances with no explicit CB use the same sharedCircuitBreaker", () => {
    const clientA = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    const clientB = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

    // Access the private field via a cast so we can assert identity.
    const cbA = (clientA as any).circuitBreaker as CircuitBreaker;
    const cbB = (clientB as any).circuitBreaker as CircuitBreaker;

    expect(cbA).toBe(cbB);
    expect(cbA).toBe(sharedCircuitBreaker);
  });

  it("failures recorded on one DatadogClient instance open the circuit for another instance", () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    const clientA = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    const clientB = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

    const endpoint = "/v1/monitor";

    // Record enough failures via clientA to open the circuit.
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      (clientA as any).circuitBreaker.recordFailure(endpoint);
    }

    // clientB's breaker is the same instance, so the circuit is open for it too.
    expect((clientB as any).circuitBreaker.isOpen(endpoint)).toBe(true);

    vi.useRealTimers();
  });

  it("explicit circuitBreaker injection bypasses the shared instance", () => {
    const isolatedCB = new CircuitBreaker();
    const client = new DatadogClient({
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      circuitBreaker: isolatedCB,
    });

    expect((client as any).circuitBreaker).toBe(isolatedCB);
    expect((client as any).circuitBreaker).not.toBe(sharedCircuitBreaker);
  });

  it("explicit CB injection does not affect the shared breaker state", () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    const isolatedCB = new CircuitBreaker();
    const isolatedClient = new DatadogClient({
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      circuitBreaker: isolatedCB,
    });

    const endpoint = "/v1/query";

    // Trip the isolated breaker.
    for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
      (isolatedClient as any).circuitBreaker.recordFailure(endpoint);
    }

    // The shared breaker should still be closed for this endpoint.
    expect(sharedCircuitBreaker.isOpen(endpoint)).toBe(false);

    vi.useRealTimers();
  });

  it("sharedCircuitBreaker is exported from circuitBreaker.ts", () => {
    expect(sharedCircuitBreaker).toBeInstanceOf(CircuitBreaker);
  });
});
