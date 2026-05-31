// SS-007: Circuit breaker — per-endpoint
// closed → open (after THRESHOLD failures) → half-open (after RESET_MS) → closed/open
// FIX-3 (F-OBS-HIGH-3): onStateChange callback fires a sink event on every CB transition.

import {
  CIRCUIT_BREAKER_THRESHOLD,
  CIRCUIT_BREAKER_RESET_MS,
} from "../constants.js";

export type CircuitState = "closed" | "open" | "half_open";

/** Payload emitted on every circuit breaker state transition. */
export interface CbStateChangeEvent {
  cb_name: string;
  from_state: CircuitState;
  to_state: CircuitState;
  failure_count: number;
  timestamp: string;
}

interface CircuitEntry {
  state: CircuitState;
  failures: number;
  lastFailure: number;
}

export class CircuitBreaker {
  private circuits = new Map<string, CircuitEntry>();
  private readonly onStateChange?: (event: CbStateChangeEvent) => void;

  constructor(onStateChange?: (event: CbStateChangeEvent) => void) {
    this.onStateChange = onStateChange;
  }

  private getEntry(endpoint: string): CircuitEntry {
    let entry = this.circuits.get(endpoint);
    if (!entry) {
      entry = { state: "closed", failures: 0, lastFailure: 0 };
      this.circuits.set(endpoint, entry);
    }
    return entry;
  }

  private emitTransition(cb_name: string, from_state: CircuitState, to_state: CircuitState, failure_count: number): void {
    if (this.onStateChange && from_state !== to_state) {
      try {
        this.onStateChange({
          cb_name,
          from_state,
          to_state,
          failure_count,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // onStateChange errors must never propagate into the hot path.
      }
    }
  }

  canExecute(endpoint: string): boolean {
    const entry = this.getEntry(endpoint);

    if (entry.state === "closed") return true;

    if (entry.state === "open") {
      const elapsed = Date.now() - entry.lastFailure;
      if (elapsed >= CIRCUIT_BREAKER_RESET_MS) {
        const from = entry.state;
        entry.state = "half_open";
        this.emitTransition(endpoint, from, "half_open", entry.failures);
        return true; // Allow one probe
      }
      return false;
    }

    // half_open: allow probe
    return true;
  }

  recordSuccess(endpoint: string): void {
    const entry = this.getEntry(endpoint);
    const from = entry.state;
    entry.state = "closed";
    entry.failures = 0;
    this.emitTransition(endpoint, from, "closed", 0);
  }

  recordFailure(endpoint: string): void {
    const entry = this.getEntry(endpoint);
    entry.failures++;
    entry.lastFailure = Date.now();

    if (entry.failures >= CIRCUIT_BREAKER_THRESHOLD) {
      const from = entry.state;
      entry.state = "open";
      this.emitTransition(endpoint, from, "open", entry.failures);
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
      const from = entry.state;
      entry.state = "half_open";
      this.emitTransition(endpoint, from, "half_open", entry.failures);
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
