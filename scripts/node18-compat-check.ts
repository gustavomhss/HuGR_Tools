#!/usr/bin/env tsx
/**
 * scripts/node18-compat-check.ts
 *
 * Node 18 LTS compatibility probe for the HuGR toolkit runtime.
 * Run on any Node >= 18.17.0 to verify all hot-path APIs are available.
 *
 * Usage:
 *   pnpm check:node18
 *   tsx scripts/node18-compat-check.ts
 */

// ---------------------------------------------------------------------------
// Probe helpers
// ---------------------------------------------------------------------------

type Status = "PASS" | "FAIL" | "WARN";
interface ProbeResult {
  api: string;
  status: Status;
  nodeFloor: string;
  detail: string;
}

const results: ProbeResult[] = [];

function probe(api: string, nodeFloor: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      results.push({ api, status: "PASS", nodeFloor, detail: "ok" });
    })
    .catch((err: unknown) => {
      results.push({
        api,
        status: "FAIL",
        nodeFloor,
        detail: err instanceof Error ? err.message : String(err),
      });
    });
}

// ---------------------------------------------------------------------------
// Probes
// ---------------------------------------------------------------------------

async function runProbes(): Promise<void> {
  // 1. crypto.subtle.digest — used in packages/kernel/src/identity/hugr-auth.ts
  //    In ESM context, bare 'crypto' = globalThis.crypto (Web Crypto API).
  //    Available in Node 18+ (experimental but not flagged); stable in Node 19+.
  await probe("crypto.subtle.digest (SHA-256)", "18.0.0", async () => {
    const data = new TextEncoder().encode("hugr-test");
    const buf = await crypto.subtle.digest("SHA-256", data);
    const hex = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (hex.length !== 64) throw new Error(`unexpected hash length: ${hex.length}`);
  });

  // 2. crypto.randomUUID — used in scripts/bridge-reference/proxy.ts (bare global)
  //    Available via globalThis.crypto since Node 14.17.0.
  await probe("crypto.randomUUID (global)", "14.17.0", () => {
    const id = crypto.randomUUID();
    if (id.split("-").length !== 5) throw new Error(`unexpected UUID format: ${id}`);
  });

  // 3. AbortController — used in kernel/src/http/client.ts, hugr-auth.ts, smoke/runner.ts, proxy.ts
  //    Global since Node 15.0.0.
  await probe("AbortController (global)", "15.0.0", () => {
    const ctrl = new AbortController();
    ctrl.abort();
    if (!ctrl.signal.aborted) throw new Error("signal not aborted");
  });

  // 4. fetch (global) — used in kernel/src/http/client.ts, shared/src/datadog/client.ts,
  //    shared/src/middleware/payment.ts, scripts/smoke/runner.ts.
  //    Experimental in Node 18.0.0–18.16.x; stable in Node 18.17.0+.
  await probe("fetch (global)", "18.17.0", async () => {
    if (typeof fetch !== "function") throw new Error("fetch is not a function");
    // Do NOT make a real HTTP request — just verify the symbol is present and callable.
    // A call to an invalid URL will throw; that still proves fetch exists.
    try {
      await fetch("http://127.0.0.1:0/non-existent", { signal: AbortSignal.timeout(10) });
    } catch {
      // Expected — network error or abort. The symbol was resolved, which is what we test.
    }
  });

  // 5. TextEncoder / TextDecoder — used in hugr-auth.ts and throughout.
  //    Global since Node 11.0.0.
  await probe("TextEncoder / TextDecoder", "11.0.0", () => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const buf = enc.encode("hello");
    if (dec.decode(buf) !== "hello") throw new Error("round-trip mismatch");
  });

  // 6. URL (global) — used in kernel/src/http/client.ts, shared/src/datadog/client.ts.
  //    Global since Node 10.0.0.
  await probe("URL (global)", "10.0.0", () => {
    const u = new URL("https://api.datadoghq.com/api/v1/monitors?filter=test");
    if (u.hostname !== "api.datadoghq.com") throw new Error("URL parse failed");
  });

  // 7. structuredClone — found only in test files (packages/forge/tests).
  //    Available since Node 17.0.0. Not used in production hot paths.
  await probe("structuredClone (test-only usage)", "17.0.0", () => {
    const clone = structuredClone({ a: 1, b: [2, 3] });
    if (clone.a !== 1 || clone.b[1] !== 3) throw new Error("clone mismatch");
  });

  // 8. import.meta.url — used in scripts/smoke/runner.ts for manifest path resolution.
  //    Standard ESM; supported since Node 12.
  await probe("import.meta.url (ESM)", "12.0.0", () => {
    if (typeof import.meta.url !== "string") throw new Error("import.meta.url not a string");
    if (!import.meta.url.startsWith("file://")) throw new Error(`unexpected scheme: ${import.meta.url}`);
  });

  // 9. AbortSignal.timeout — used in this probe script above; bonus check.
  //    Available since Node 17.3.0. Not used in production hot paths but handy.
  await probe("AbortSignal.timeout (bonus)", "17.3.0", () => {
    if (typeof AbortSignal.timeout !== "function") {
      results[results.length - 1]!.status = "WARN";
      results[results.length - 1]!.detail = "not available — not used in production code, safe to ignore";
      return;
    }
    const sig = AbortSignal.timeout(60_000);
    if (sig.aborted) throw new Error("signal already aborted");
  });

  // 10. Array.fromAsync — NOT found in codebase. Flag if it shows up in future.
  //     Available only in Node 22.0.0.
  await probe("Array.fromAsync (NOT used — sentinel)", "22.0.0", () => {
    if (typeof (Array as unknown as Record<string, unknown>)["fromAsync"] === "function") {
      // It exists — flag it so the report notes it if the code ever starts using it.
      results[results.length - 1]!.detail = "present in this runtime but NOT used in codebase";
      results[results.length - 1]!.status = "WARN";
    } else {
      results[results.length - 1]!.detail = "not present (as expected on < Node 22)";
    }
  });

  // 11. Object.groupBy — NOT found in codebase. Node 21.0.0+.
  await probe("Object.groupBy (NOT used — sentinel)", "21.0.0", () => {
    if (typeof (Object as unknown as Record<string, unknown>)["groupBy"] === "function") {
      results[results.length - 1]!.detail = "present in this runtime but NOT used in codebase";
      results[results.length - 1]!.status = "WARN";
    } else {
      results[results.length - 1]!.detail = "not present (as expected on < Node 21)";
    }
  });
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function printReport(): void {
  const nodeVer = process.version;
  const width = 50;

  console.log("");
  console.log("=".repeat(70));
  console.log("  HuGR Node 18 Compatibility Probe");
  console.log(`  Runtime: Node ${nodeVer}`);
  console.log("=".repeat(70));
  console.log("");

  let allPass = true;

  for (const r of results) {
    const icon = r.status === "PASS" ? "PASS" : r.status === "WARN" ? "WARN" : "FAIL";
    const label = r.api.padEnd(width);
    const floor = `(>=${r.nodeFloor})`.padEnd(12);
    console.log(`  [${icon}] ${label} ${floor}  ${r.detail}`);
    if (r.status === "FAIL") allPass = false;
  }

  console.log("");

  const pass = results.filter((r) => r.status === "PASS").length;
  const warn = results.filter((r) => r.status === "WARN").length;
  const fail = results.filter((r) => r.status === "FAIL").length;

  console.log(`  Results: ${pass} PASS  ${warn} WARN  ${fail} FAIL`);
  console.log("");

  if (allPass) {
    console.log("  All critical APIs are available on this runtime.");
    console.log("  Recommended minimum: Node >=18.17.0 (fetch stabilized).");
  } else {
    console.log("  One or more FAIL results — see above.");
    console.log("  Upgrade to Node >=18.17.0 or >=20.0.0 (LTS recommended).");
  }

  console.log("=".repeat(70));
  console.log("");

  if (!allPass) process.exit(1);
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

runProbes().then(printReport).catch((err) => {
  console.error("Probe script crashed:", err);
  process.exit(2);
});
