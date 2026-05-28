// Circuit breaker — per-endpoint state machine.
// closed → open (after threshold failures) → half-open (after resetMs) → closed/open.

import type { CircuitBreakerPolicy } from "./types.js";

const DEFAULT_THRESHOLD = 5;
const DEFAULT_RESET_MS = 60_000;

type CircuitState = "closed" | "open" | "half_open";

interface CircuitEntry {
  state: CircuitState;
  failures: number;
  lastFailure: number;
}

export class CircuitBreaker {
  private readonly threshold: number;
  private readonly resetMs: number;
  private readonly circuits = new Map<string, CircuitEntry>();

  constructor(policy?: CircuitBreakerPolicy) {
    this.threshold = policy?.threshold ?? DEFAULT_THRESHOLD;
    this.resetMs = policy?.resetMs ?? DEFAULT_RESET_MS;
  }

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
      if (elapsed >= this.resetMs) {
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

    if (entry.failures >= this.threshold) {
      entry.state = "open";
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
