// RateLimiter — a Durable-Object-backed, strictly-global sliding-window limiter.
//
// WHY A DURABLE OBJECT
// CF Workers run a deployment across many isolates, each with its own module
// state.  A `Map`-in-the-closure limiter is therefore per-isolate: a caller can
// multiply their effective quota by spreading requests across isolates
// (see docs/architecture/RATELIMIT.md, "CF Worker isolate semantics").  A Durable
// Object is the opposite: for a given id there is exactly ONE instance globally,
// and every isolate that derives the same id routes to it.  Sharding the id by
// user (`rl:<userId>`) gives a strict per-user cap while distributing load.
//
// PROTOCOL
// The Worker talks to the DO over its `fetch` interface (the only way to reach a
// DO).  Request:  POST /consume  { key, windowMs, maxRequests }
// Response: 200 { allowed, count, limit, resetInSec }.  The DO owns the window
// arithmetic so the decision is made in exactly one place under the DO's
// single-threaded, strongly-consistent storage — no races across isolates.

import type { DurableObjectState, DurableStorage } from "./types.js";

/** Persisted per-key window state.  Mirrors the in-memory `RateLimitEntry`. */
interface WindowState {
  count: number;
  windowStart: number;
}

/** Wire request body for `POST /consume`. */
export interface ConsumeRequest {
  key: string;
  windowMs: number;
  maxRequests: number;
}

/** Wire response body for `POST /consume`. */
export interface ConsumeResponse {
  allowed: boolean;
  count: number;
  limit: number;
  /** Seconds until the current window resets (only meaningful when !allowed). */
  resetInSec: number;
}

/**
 * Durable Object class. Deployed via a `[[durable_objects.bindings]]` entry in
 * wrangler.toml (the exact block is in docs/architecture/RATELIMIT.md and is
 * handed to ). The constructor signature matches CF's DO contract
 * `(state, env)`; only `state.storage` is used.
 *
 * The class is runtime-agnostic: `DurableObjectState` here is the kernel's
 * minimal interface (durable/types.ts), structurally compatible with CF's
 * `DurableObjectState`, so the same class is unit-testable on Node with a mock
 * storage.
 */
export class RateLimiter {
  private readonly storage: DurableStorage;

  // env is part of the CF DO constructor contract; the limiter does not read it
  // today but accepting it keeps the signature drop-in for the Workers runtime.
  constructor(state: DurableObjectState, _env?: Record<string, unknown>) {
    this.storage = state.storage;
  }

  /**
   * DO entry point. The only supported route is `POST /consume`.
   * All decision logic runs here, serialized by the DO runtime, so two isolates
   * racing the same key cannot both slip past the cap.
   */
  async fetch(input: Request | string, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);

    if (request.method !== "POST" || url.pathname !== "/consume") {
      return jsonResponse({ error: "not_found" }, 404);
    }

    let body: ConsumeRequest;
    try {
      body = (await request.json()) as ConsumeRequest;
    } catch {
      return jsonResponse({ error: "bad_request" }, 400);
    }

    if (
      typeof body.key !== "string" ||
      !Number.isFinite(body.windowMs) ||
      !Number.isFinite(body.maxRequests)
    ) {
      return jsonResponse({ error: "bad_request" }, 400);
    }

    const verdict = await this.consume(body.key, body.windowMs, body.maxRequests);
    return jsonResponse(verdict, 200);
  }

  /**
   * Pure window arithmetic against DO storage. Exposed (not just inlined in
   * `fetch`) so tests can drive the sliding window directly without constructing
   * Requests, and so the in-memory test store can reuse the identical semantics.
   */
  async consume(key: string, windowMs: number, maxRequests: number): Promise<ConsumeResponse> {
    const now = Date.now();
    const storageKey = `w:${key}`;
    let entry = await this.storage.get<WindowState>(storageKey);

    // Start a fresh window when absent or expired — identical reset semantics to
    // the legacy in-memory limiter (server.ts checkRateLimit) so behaviour is
    // unchanged across backends.
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { count: 0, windowStart: now };
    }

    if (entry.count >= maxRequests) {
      const resetInMs = entry.windowStart + windowMs - now;
      const resetInSec = Math.max(0, Math.ceil(resetInMs / 1000));
      // Persist the (unchanged) entry so a concurrent fresh window isn't lost.
      await this.storage.put(storageKey, entry);
      return { allowed: false, count: entry.count, limit: maxRequests, resetInSec };
    }

    entry.count++;
    await this.storage.put(storageKey, entry);
    return { allowed: true, count: entry.count, limit: maxRequests, resetInSec: 0 };
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
