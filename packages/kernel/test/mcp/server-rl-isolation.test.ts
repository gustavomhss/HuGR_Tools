// W12-RL-CLOSURE — Regression test: two createServer instances have independent rateLimitStores.
//
// BENCH-EVIL-2 S13 (HIGH) found that rateLimitStore was declared at module scope,
// causing cross-server quota collision when two createServer instances ran in the
// same Node process. This test asserts that the fix holds: each createServer call
// gets its own Map and quota counters do NOT cross-contaminate.

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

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

function makeConfig(
  user: User,
  maxRequests: number,
): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(user),
    tools: [echoTool],
    buildProvider: () => ({}),
    rateLimit: { windowMs: 60_000, maxRequests },
  };
}

// ── W12 Regression Tests ──────────────────────────────────────────────────────

describe("W12-RL-CLOSURE — two createServer instances have independent rateLimitStores", () => {
  it("exhausting quota on server A does NOT rate-limit the same user on server B", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 3;
    const userId = "w12-shared-user";
    const user = makeUser(userId);

    // Two servers in the same process, same user, same rateLimit cap.
    const serverA = createServer(makeConfig(user, MAX));
    const serverB = createServer(makeConfig(user, MAX));

    // Exhaust server A's quota fully.
    for (let i = 0; i < MAX; i++) {
      const res = await serverA.handleRequest(makeCallRequest(), {});
      expect(res.status).toBe(200);
    }

    // Next call to server A must be rate-limited (quota exhausted).
    const limitedOnA = await serverA.handleRequest(makeCallRequest(), {});
    expect(limitedOnA.status).toBe(429);

    // All MAX calls to server B must succeed — it has its own store (fresh quota).
    let serverBOk = 0;
    for (let i = 0; i < MAX; i++) {
      const res = await serverB.handleRequest(makeCallRequest(), {});
      if (res.status === 200) serverBOk++;
    }

    // Core assertion: total accepted = 2 × MAX (not 1 × MAX as with the shared store bug).
    expect(serverBOk).toBe(MAX);

    vi.useRealTimers();
  });

  it("total accepted requests across 2 servers = 2 × maxRequests (not 1 × maxRequests)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 5;
    const userId = "w12-total-cap-user";
    const user = makeUser(userId);

    const serverA = createServer(makeConfig(user, MAX));
    const serverB = createServer(makeConfig(user, MAX));

    let totalOk = 0;

    // Hit server A MAX times — all should succeed.
    for (let i = 0; i < MAX; i++) {
      const res = await serverA.handleRequest(makeCallRequest(), {});
      if (res.status === 200) totalOk++;
    }

    // Hit server B MAX times — all should succeed (independent store).
    for (let i = 0; i < MAX; i++) {
      const res = await serverB.handleRequest(makeCallRequest(), {});
      if (res.status === 200) totalOk++;
    }

    // If stores were shared: totalOk === MAX (the bug).
    // If stores are independent: totalOk === 2 × MAX (the fix).
    expect(totalOk).toBe(2 * MAX);

    vi.useRealTimers();
  });

  it("per-instance _resetRateLimitStore resets only that server, not the other", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const MAX = 2;
    const userId = "w12-reset-isolation-user";
    const user = makeUser(userId);

    const serverA = createServer(makeConfig(user, MAX));
    const serverB = createServer(makeConfig(user, MAX));

    // Exhaust both servers.
    for (let i = 0; i < MAX; i++) {
      await serverA.handleRequest(makeCallRequest(), {});
      await serverB.handleRequest(makeCallRequest(), {});
    }

    // Both should be rate-limited.
    const limitedA = await serverA.handleRequest(makeCallRequest(), {});
    const limitedB = await serverB.handleRequest(makeCallRequest(), {});
    expect(limitedA.status).toBe(429);
    expect(limitedB.status).toBe(429);

    // Reset ONLY server A.
    serverA._resetRateLimitStore();

    // Server A should now accept requests again.
    const afterResetA = await serverA.handleRequest(makeCallRequest(), {});
    expect(afterResetA.status).toBe(200);

    // Server B must still be rate-limited — its store was NOT touched.
    const stillLimitedB = await serverB.handleRequest(makeCallRequest(), {});
    expect(stillLimitedB.status).toBe(429);

    vi.useRealTimers();
  });
});
