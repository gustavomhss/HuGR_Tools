// Clock port — for deterministic testing.

export interface Clock {
  now(): number; // unix ms
}

export const systemClock: Clock = {
  now: () => Date.now(),
};
