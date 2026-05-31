// Circuit breaker — per-endpoint state machine.
// closed → open (after threshold failures) → half-open (after resetMs) → closed/open.
// FIX-3 (F-OBS-HIGH-3): onStateChange callback fires a sink event on every CB transition.

import type { CircuitBreakerPolicy } from "./types.js";

const DEFAULT_THRESHOLD = 5;
const DEFAULT_RESET_MS = 60_000;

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
  private readonly threshold: number;
  private readonly resetMs: number;
  private readonly circuits = new Map<string, CircuitEntry>();
  private readonly onStateChange?: (event: CbStateChangeEvent) => void;

  constructor(policy?: CircuitBreakerPolicy, onStateChange?: (event: CbStateChangeEvent) => void) {
    this.threshold = policy?.threshold ?? DEFAULT_THRESHOLD;
    this.resetMs = policy?.resetMs ?? DEFAULT_RESET_MS;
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
      if (elapsed >= this.resetMs) {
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

    if (entry.failures >= this.threshold) {
      const from = entry.state;
      entry.state = "open";
      this.emitTransition(endpoint, from, "open", entry.failures);
    }
  }

  getState(endpoint: string): CircuitState {
    return this.getEntry(endpoint).state;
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
