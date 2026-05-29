// SS-007: Circuit breaker — per-endpoint
// closed → open (after THRESHOLD failures) → half-open (after RESET_MS) → closed/open

import {
  CIRCUIT_BREAKER_THRESHOLD,
  CIRCUIT_BREAKER_RESET_MS,
} from "../constants.js";

type CircuitState = "closed" | "open" | "half_open";

interface CircuitEntry {
  state: CircuitState;
  failures: number;
  lastFailure: number;
}

export class CircuitBreaker {
  private circuits = new Map<string, CircuitEntry>();

  private getEntry(endpoint: string): CircuitEntry {
    let entry = this.circuits.get(endpoint);
    if (!entry) {
      entry = { state: "closed", failures: 0, lastFailure: 0 };
      this.circuits.set(endpoint, entry);
    }
    return entry;
  }

  canExecute(endpoint: string): boolean {
    const entry = this.getEntry(endpoint);

    if (entry.state === "closed") return true;

    if (entry.state === "open") {
      const elapsed = Date.now() - entry.lastFailure;
      if (elapsed >= CIRCUIT_BREAKER_RESET_MS) {
        entry.state = "half_open";
        return true; // Allow one probe
      }
      return false;
    }

    // half_open: allow probe
    return true;
  }

  recordSuccess(endpoint: string): void {
    const entry = this.getEntry(endpoint);
    entry.state = "closed";
    entry.failures = 0;
  }

  recordFailure(endpoint: string): void {
    const entry = this.getEntry(endpoint);
    entry.failures++;
    entry.lastFailure = Date.now();

    if (entry.failures >= CIRCUIT_BREAKER_THRESHOLD) {
      entry.state = "open";
    }
  }

  getState(endpoint: string): CircuitState {
    const entry = this.getEntry(endpoint);
    // Lazy half_open transition: a previously-opened circuit whose reset window
    // has elapsed reports half_open here too, matching canExecute()'s view.
    // Without this, getState() can lie ("open") while canExecute() says probe-ok.
    if (
      entry.state === "open" &&
      Date.now() - entry.lastFailure >= CIRCUIT_BREAKER_RESET_MS
    ) {
      entry.state = "half_open";
    }
    return entry.state;
  }

  isOpen(endpoint: string): boolean {
    return !this.canExecute(endpoint);
  }

  reset(endpoint: string): void {
    this.circuits.delete(endpoint);
  }

  resetAll(): void {
    this.circuits.clear();
  }
}

/**
 * Module-level singleton CircuitBreaker shared across all DatadogClient instances
 * that do not inject their own breaker.
 *
 * Using a shared instance ensures cross-request failure isolation actually works:
 * if a given Datadog endpoint accumulates failures across multiple requests, the
 * circuit opens for ALL subsequent requests rather than each request seeing a fresh
 * (always-closed) breaker.
 *
 * Consumers that need isolated state (e.g. tests) can construct a new CircuitBreaker()
 * and pass it via `DatadogClientConfig.circuitBreaker`.
 */
export const sharedCircuitBreaker = new CircuitBreaker();
