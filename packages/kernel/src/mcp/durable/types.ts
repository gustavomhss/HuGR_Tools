// Durable-Object binding contracts — the minimal slice of the CF Workers API
// the kernel rate-limiter depends on.  We hand-roll these (rather than pulling in
// the full @cloudflare/workers-types surface at the call site) so the kernel's
// rate-limit plumbing compiles identically on Node (tests/local) and on Workers,
// and so a mock store can implement the exact same shape in unit tests.
//
//  (distributed rate-limit). These mirror the public CF API:
//   - DurableObjectNamespace.idFromName(name) -> DurableObjectId
//   - DurableObjectNamespace.get(id)          -> DurableObjectStub
//   - DurableObjectStub.fetch(request)        -> Promise<Response>

/** Opaque Durable Object id, produced by a namespace from a name or string. */
export interface DurableObjectId {
  toString(): string;
}

/**
 * A stub handle to a single Durable Object instance.  Calling `fetch` routes the
 * request to the (single, globally-coordinated) DO identified by the stub — this is
 * the property that makes the limiter strictly distributed: every isolate that
 * derives the same id talks to the same object.
 */
export interface DurableObjectStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

/** A Durable Object namespace binding (the thing wrangler injects into `env`). */
export interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

/**
 * The minimal slice of `DurableObjectState.storage` the `RateLimiter` class uses.
 * On Workers this is `this.ctx.storage` (transactional, strongly-consistent KV).
 * In tests a plain in-memory map satisfies the same contract.
 */
export interface DurableStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}

/** The `DurableObjectState` slice the limiter touches (just `storage`). */
export interface DurableObjectState {
  storage: DurableStorage;
}

/**
 * The minimal slice of a CF KV namespace the KV-backed limiter uses.  KV is
 * eventually-consistent, so the KV backend is a *best-effort* global limiter
 * (cheaper, weaker) — see `rate-limit.ts` for the consistency trade-off note.
 */
export interface KVNamespace {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}
