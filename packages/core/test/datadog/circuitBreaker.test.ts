import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CircuitBreaker } from "../../src/datadog/circuitBreaker.js";

// Constants from src/constants.ts
const CIRCUIT_BREAKER_THRESHOLD = 5;
const CIRCUIT_BREAKER_RESET_MS = 60_000;

describe("CircuitBreaker", () => {
  let cb: CircuitBreaker;

  beforeEach(() => {
    vi.useFakeTimers();
    cb = new CircuitBreaker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ──────────────────────────────────────────────
  // Initial state
  // ──────────────────────────────────────────────

  describe("initial state", () => {
    it("starts in closed state", () => {
      expect(cb.getState("/v1/query")).toBe("closed");
    });

    it("isOpen returns false initially", () => {
      expect(cb.isOpen("/v1/query")).toBe(false);
    });

    it("canExecute returns true initially", () => {
      expect(cb.canExecute("/v1/query")).toBe(true);
    });
  });

  // ──────────────────────────────────────────────
  // Closed → Open after THRESHOLD failures
  // ──────────────────────────────────────────────

  describe("closed -> open transition", () => {
    it("remains closed after fewer than THRESHOLD failures", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD - 1; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("closed");
      expect(cb.isOpen("/v1/query")).toBe(false);
    });

    it("opens after exactly THRESHOLD failures", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("open");
      expect(cb.isOpen("/v1/query")).toBe(true);
    });

    it("isOpen returns true when circuit is open", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.isOpen("/v1/query")).toBe(true);
      expect(cb.canExecute("/v1/query")).toBe(false);
    });
  });

  // ──────────────────────────────────────────────
  // Open → Half-open after RESET_MS
  // ──────────────────────────────────────────────

  describe("open -> half-open transition", () => {
    it("transitions to half-open after RESET_MS elapsed", () => {
      // Open the circuit
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.isOpen("/v1/query")).toBe(true);

      // Advance time past reset window
      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS);

      // canExecute triggers the transition to half_open
      expect(cb.canExecute("/v1/query")).toBe(true);
      expect(cb.getState("/v1/query")).toBe("half_open");
    });

    it("stays open before RESET_MS elapsed", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }

      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS - 1);

      expect(cb.canExecute("/v1/query")).toBe(false);
      expect(cb.getState("/v1/query")).toBe("open");
    });

    it("isOpen returns false when half-open (allows probe)", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }

      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS);

      // isOpen calls canExecute which transitions to half_open
      expect(cb.isOpen("/v1/query")).toBe(false);
    });
  });

  // ──────────────────────────────────────────────
  // Half-open → Closed on success
  // ──────────────────────────────────────────────

  describe("half-open -> closed on success", () => {
    it("closes circuit on success in half-open state", () => {
      // Open the circuit
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("open");

      // Transition to half-open
      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS);
      cb.canExecute("/v1/query"); // triggers half_open

      expect(cb.getState("/v1/query")).toBe("half_open");

      // Record success
      cb.recordSuccess("/v1/query");

      expect(cb.getState("/v1/query")).toBe("closed");
      expect(cb.isOpen("/v1/query")).toBe(false);
    });

    it("resets failure count on success", () => {
      // Open the circuit
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }

      // Transition to half-open, then success
      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS);
      cb.canExecute("/v1/query");
      cb.recordSuccess("/v1/query");

      // Now 4 more failures should NOT open the circuit (counter was reset)
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD - 1; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("closed");
    });
  });

  // ──────────────────────────────────────────────
  // Half-open → Open on failure
  // ──────────────────────────────────────────────

  describe("half-open -> open on failure", () => {
    it("re-opens circuit on failure in half-open state", () => {
      // Open the circuit
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }

      // Transition to half-open
      vi.advanceTimersByTime(CIRCUIT_BREAKER_RESET_MS);
      cb.canExecute("/v1/query");
      expect(cb.getState("/v1/query")).toBe("half_open");

      // Fail in half-open — already at THRESHOLD failures, one more pushes it open
      cb.recordFailure("/v1/query");

      expect(cb.getState("/v1/query")).toBe("open");
      expect(cb.isOpen("/v1/query")).toBe(true);
    });
  });

  // ──────────────────────────────────────────────
  // recordSuccess / recordFailure behavior
  // ──────────────────────────────────────────────

  describe("recordSuccess / recordFailure behavior", () => {
    it("recordSuccess in closed state keeps it closed", () => {
      cb.recordSuccess("/v1/query");
      expect(cb.getState("/v1/query")).toBe("closed");
    });

    it("recordSuccess resets failure count and state", () => {
      // Accumulate some failures
      cb.recordFailure("/v1/query");
      cb.recordFailure("/v1/query");
      cb.recordSuccess("/v1/query");

      // Need THRESHOLD fresh failures to open again
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD - 1; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("closed");
    });

    it("recordFailure increments failure count", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.getState("/v1/query")).toBe("open");
    });
  });

  // ──────────────────────────────────────────────
  // Per-endpoint isolation
  // ──────────────────────────────────────────────

  describe("per-endpoint isolation", () => {
    it("different endpoints have independent circuit states", () => {
      // Open circuit for endpoint A
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }
      expect(cb.isOpen("/v1/query")).toBe(true);

      // Endpoint B is unaffected
      expect(cb.isOpen("/v1/monitor")).toBe(false);
      expect(cb.getState("/v1/monitor")).toBe("closed");
    });

    it("failure on one endpoint does not affect another", () => {
      cb.recordFailure("/v1/query");
      cb.recordFailure("/v1/query");
      cb.recordFailure("/v1/query");

      expect(cb.getState("/v1/query")).toBe("closed");
      expect(cb.getState("/v1/monitor")).toBe("closed");

      // Add 2 more to /v1/query to open it
      cb.recordFailure("/v1/query");
      cb.recordFailure("/v1/query");

      expect(cb.isOpen("/v1/query")).toBe(true);
      expect(cb.isOpen("/v1/monitor")).toBe(false);
    });

    it("success on one endpoint does not affect another", () => {
      // Open circuit for /v1/query
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
      }

      // Put some failures on /v1/monitor
      cb.recordFailure("/v1/monitor");
      cb.recordFailure("/v1/monitor");

      // Success on /v1/monitor
      cb.recordSuccess("/v1/monitor");

      // /v1/query should still be open
      expect(cb.isOpen("/v1/query")).toBe(true);
      expect(cb.isOpen("/v1/monitor")).toBe(false);
    });
  });

  // ──────────────────────────────────────────────
  // Reset methods
  // ──────────────────────────────────────────────

  describe("reset methods", () => {
    it("reset(endpoint) clears state for that endpoint only", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
        cb.recordFailure("/v1/monitor");
      }

      cb.reset("/v1/query");

      expect(cb.getState("/v1/query")).toBe("closed");
      expect(cb.isOpen("/v1/query")).toBe(false);
      expect(cb.getState("/v1/monitor")).toBe("open");
    });

    it("resetAll() clears all endpoints", () => {
      for (let i = 0; i < CIRCUIT_BREAKER_THRESHOLD; i++) {
        cb.recordFailure("/v1/query");
        cb.recordFailure("/v1/monitor");
      }

      cb.resetAll();

      expect(cb.getState("/v1/query")).toBe("closed");
      expect(cb.getState("/v1/monitor")).toBe("closed");
    });
  });
});
