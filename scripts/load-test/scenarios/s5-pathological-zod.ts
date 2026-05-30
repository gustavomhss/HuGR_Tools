#!/usr/bin/env tsx
/**
 * S5 — Pathological zod schemas
 *
 * Boot the worker-host with PATHOLOGICAL_SCHEMA=1 which registers a
 * tool whose Zod schema is 10-deep discriminatedUnion with refinements,
 * plus optional rich extras.  Measure:
 *  - z.toJSONSchema cost in-process (microbench)
 *  - serialised JSON Schema size
 *  - end-to-end tools/list p99 with the pathological tool present
 *
 * Goal: identify worst-case schema serialisation cost a single rogue
 * tool can impose on every tools/list response.
 */

import { startHost, makeToken, listPayload, postRpc, summarise, runWithConcurrency, writeResult } from "../lib/host.js";
import { z } from "zod";

const N = 200;
const CONCURRENCY = 50;

// Rebuild the same pathological schema here for the microbench. Must stay
// in sync with the schema in worker-host.ts (else metrics drift). Kept
// intentionally duplicated so this script is self-contained.
function buildPathologicalSchema() {
  const leaf = z.object({ k: z.string().min(1).max(64), v: z.number().int().min(0) }).strict();
  let nested: any = leaf;
  for (let i = 0; i < 10; i++) {
    const branchA = z.object({
      kind: z.literal(`a${i}`),
      payload: nested,
      tags: z.array(z.string()).optional(),
    }).strict();
    const branchB = z.object({
      kind: z.literal(`b${i}`),
      payload: nested,
      meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    }).strict();
    nested = z.discriminatedUnion("kind", [branchA, branchB])
      .refine((v: any) => v.kind.length > 0, { message: "kind required" });
  }
  return z.object({
    root: nested,
    extra_string: z.string().max(10_000).optional(),
    extra_records: z.array(z.object({ id: z.string(), n: z.number() })).max(100).optional(),
  }).strict();
}

async function main() {
  // --- Microbench: z.toJSONSchema for the pathological schema --------------
  console.log("[S5] microbench: z.toJSONSchema on 10-deep discriminated union");
  const schema = buildPathologicalSchema();
  // Warmup
  for (let i = 0; i < 10; i++) z.toJSONSchema(schema as any);
  const microLatencies: number[] = [];
  let serialized = "";
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const json = z.toJSONSchema(schema as any) as Record<string, unknown>;
    microLatencies.push(performance.now() - t0);
    serialized = JSON.stringify(json);
  }
  const microStats = summarise(microLatencies);
  console.log(`[S5] z.toJSONSchema avg=${microStats.avg.toFixed(3)} ms, p99=${microStats.p99.toFixed(3)} ms, output=${serialized.length} bytes`);

  // --- E2E: tools/list with the pathological tool present -----------------
  console.log("[S5] booting kernel with PATHOLOGICAL_SCHEMA=1 (4 tools)");
  const host = await startHost({ port: 8805, rateLimitMax: 10_000_000, pathologicalSchema: true });
  try {
    const warm = makeToken("s5-warm");
    for (let i = 0; i < 10; i++) await postRpc(host.baseUrl, listPayload(i), warm);
    const probe = await fetch(`${host.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${warm}` },
      body: listPayload(0),
    });
    const probeBytes = Buffer.byteLength(await probe.text());

    console.log(`[S5] firing ${N} tools/list calls (concurrency=${CONCURRENCY})`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, listPayload(i), makeToken(`s5-user-${i}`));
    });
    const elapsedMs = performance.now() - t0;
    const ok = outcomes.filter((o) => o.status === "ok").length;
    const stats = summarise(outcomes.map((o) => o.latencyMs));

    const summary = {
      microbench: {
        n: 100,
        avg_ms: microStats.avg,
        p50_ms: microStats.p50,
        p99_ms: microStats.p99,
        max_ms: microStats.max,
        serialised_bytes: serialized.length,
      },
      e2e_tools_list: {
        n: N,
        elapsed_ms: elapsedMs,
        rps: N / (elapsedMs / 1000),
        ok,
        errors: N - ok,
        latency: stats,
        response_bytes: probeBytes,
      },
      headline: `Pathological schema serialises in ${microStats.avg.toFixed(2)} ms avg (${serialized.length} bytes); tools/list p99 with this tool: ${stats.p99.toFixed(1)} ms.`,
    };
    const path = writeResult("s5-pathological-zod", summary);
    console.log(`[S5] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S5] FATAL:", err); process.exit(1); });
