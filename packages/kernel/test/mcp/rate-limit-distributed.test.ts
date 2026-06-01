// THE distributed property test.
//
// The whole point of the per-isolate Map limiter is bypassable because each
// CF isolate has its own Map (a user spreading requests across isolates gets
// N_isolates × cap). This test reproduces that topology and proves the
// Durable-Object backend fixes it:
//
//   - Two `createServer` instances model two isolates (each has its own
//     per-instance memory store, exactly like two isolates' closures).
//   - Both are configured with the SAME durable strategy + binding.
//   - The `env` handed to each carries the SAME DurableObjectNamespace, whose
//     `get()` always returns ONE shared RateLimiter instance (one global object).
//
// Assertion: the COMBINED accepted requests across both isolates == maxRequests
// (strict global cap), NOT 2 × maxRequests (the per-isolate bug, which the
// existing server-w12-rl-isolation.test.ts deliberately exhibits for the memory
// backend).

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import { RateLimiter } from "../../src/mcp/durable/RateLimiter.js";
import { MemoryDurableStorage } from "../../src/mcp/durable/memory-storage.js";
import type { DurableObjectNamespace } from "../../src/mcp/durable/types.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(id: string): User {
  return { id, plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeCallRequest(msg = "x"): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "echo", arguments: { message: msg } },
    }),
  });
}

const echoTool: ToolModule = {
  name: "echo",
  description: "Echoes input",
  schema: z.object({ message: z.string() }),
  handler: async ({ message }) => ({ content: `echo: ${message}` }),
};

function makeConfig(user: User, maxRequests: number): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(user),
    tools: [echoTool],
    buildProvider: () => ({}),
    rateLimit: { windowMs: 60_000, maxRequests },
    rateLimitStrategy: { kind: "durable", binding: "RATE_LIMITER" },
  };
}

/**
 * One shared global Durable Object instance behind a namespace whose `get()`
 * always returns it — regardless of which isolate / id asks. Backed by a single
 * MemoryDurableStorage so the window state is genuinely shared.
 */
function makeSharedDOEnv(): { env: Record<string, unknown>; storage: MemoryDurableStorage } {
  const storage = new MemoryDurableStorage();
  const limiter = new RateLimiter({ storage });
  const namespace: DurableObjectNamespace = {
    idFromName: (name: string) => ({ toString: () => name }),
    get: () => ({ fetch: (input, init) => limiter.fetch(input, init) }),
  };
  return { env: { RATE_LIMITER: namespace }, storage };
}

// ── Distributed property ───────────────────────────────────────────────────────

describe(" distributed rate-limit — DO cap holds across simulated isolates", () => {
  it("combined accepted across 2 isolates == maxRequests (NOT 2 × maxRequests)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 4;
    const user = makeUser("dist-user");

    // Two isolates: two createServer instances, each with its own per-instance
    // memory store — but BOTH pointed at the same shared DO via env.
    const isolateA = createServer(makeConfig(user, MAX));
    const isolateB = createServer(makeConfig(user, MAX));
    const { env } = makeSharedDOEnv();

    let accepted = 0;
    let limited = 0;
    // Interleave traffic across the two isolates, 2 × MAX total attempts.
    for (let i = 0; i < MAX * 2; i++) {
      const isolate = i % 2 === 0 ? isolateA : isolateB;
      const res = await isolate.handleRequest(makeCallRequest(), env);
      if (res.status === 200) accepted++;
      else if (res.status === 429) limited++;
    }

    // STRICT global cap: only MAX requests get through across BOTH isolates.
    expect(accepted).toBe(MAX);
    expect(limited).toBe(MAX);

    vi.useRealTimers();
  });

  it("a user cannot bypass the cap by switching isolates after exhausting one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 3;
    const user = makeUser("switcher");

    const isolateA = createServer(makeConfig(user, MAX));
    const isolateB = createServer(makeConfig(user, MAX));
    const { env } = makeSharedDOEnv();

    // Exhaust the global quota entirely via isolate A.
    for (let i = 0; i < MAX; i++) {
      const res = await isolateA.handleRequest(makeCallRequest(), env);
      expect(res.status).toBe(200);
    }
    // A is now limited.
    expect((await isolateA.handleRequest(makeCallRequest(), env)).status).toBe(429);

    // Switching to isolate B must NOT grant fresh quota — same global object.
    const onB = await isolateB.handleRequest(makeCallRequest(), env);
    expect(onB.status).toBe(429);

    vi.useRealTimers();
  });

  it("the 429 carries a rate_limited error with a resetInSec hint", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 1;
    const user = makeUser("hint-user");
    const isolate = createServer(makeConfig(user, MAX));
    const { env } = makeSharedDOEnv();

    await isolate.handleRequest(makeCallRequest(), env);
    const res = await isolate.handleRequest(makeCallRequest(), env);
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: { data: { error: string; message: string } } };
    expect(body.error.data.error).toBe("rate_limited");
    expect(body.error.data.message).toMatch(/Resets in \d+s/);

    vi.useRealTimers();
  });

  it("window resets globally after windowMs (both isolates regain quota together)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 2;
    const user = makeUser("reset-user");
    const isolateA = createServer(makeConfig(user, MAX));
    const isolateB = createServer(makeConfig(user, MAX));
    const { env } = makeSharedDOEnv();

    // Exhaust global quota.
    await isolateA.handleRequest(makeCallRequest(), env);
    await isolateB.handleRequest(makeCallRequest(), env);
    expect((await isolateA.handleRequest(makeCallRequest(), env)).status).toBe(429);

    // Advance past the window — the shared DO window expires for everyone.
    vi.advanceTimersByTime(60_001);
    expect((await isolateB.handleRequest(makeCallRequest(), env)).status).toBe(200);

    vi.useRealTimers();
  });
});
