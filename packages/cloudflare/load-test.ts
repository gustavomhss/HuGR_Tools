#!/usr/bin/env npx tsx
/**
 * Cloudflare MCP Server — Concurrency/Load Test
 *
 * Spawns the MCP server as a child process, sends 20 concurrent tool calls,
 * measures response times, and validates all return valid MCP responses.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=xxx npx tsx load-test.ts
 */

import { spawn, type ChildProcess } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface, type Interface } from "node:readline";

const __dirname = dirname(fileURLToPath(import.meta.url));

// === Config ===
const TIMEOUT_MS = 30_000;
const ACCOUNT_ID = "00000000000000000000000000000000";
const ZONE_ID = "7510958be9b64d90bcad9ea7d1208ccb";
const DOMAIN = "acme-corp-demo.com";

// === 20 different tool calls ===
const toolCalls: Array<{
  name: string;
  arguments: Record<string, unknown>;
}> = [
  // 1. DNS Incident Triage
  {
    name: "cf_dns_incident_triage",
    arguments: {
      domain: DOMAIN,
      account_id: ACCOUNT_ID,
      incident_type: "resolution_failure",
      record_types: ["A", "AAAA"],
    },
  },
  // 2. Zone Readiness Check
  {
    name: "cf_zone_readiness_check",
    arguments: {
      domain_name: DOMAIN,
      account_id: ACCOUNT_ID,
    },
  },
  // 3. Email Auth Remediation
  {
    name: "cf_email_auth_remediation",
    arguments: {
      domain_name: DOMAIN,
    },
  },
  // 4. DNS Migration Validation
  {
    name: "cf_dns_migration_validation",
    arguments: {
      domain_names: [DOMAIN],
    },
  },
  // 5. WAF Incident Triage
  {
    name: "cf_waf_incident_triage",
    arguments: {
      zone_id: ZONE_ID,
      incident_context: "Load test - checking WAF rules",
    },
  },
  // 6. Domain Portfolio Audit
  {
    name: "cf_domain_portfolio_audit",
    arguments: {
      account_id: ACCOUNT_ID,
      audit_mode: "renewal",
      expiration_threshold_days: 90,
    },
  },
  // 7. Bot Defense Tuning
  {
    name: "cf_bot_defense_tuning",
    arguments: {
      zone_id: ZONE_ID,
      account_id: ACCOUNT_ID,
    },
  },
  // 8. Incident Triage (load balancer)
  {
    name: "cf_incident_triage",
    arguments: {
      zone_id: ZONE_ID,
      incident_type: "pool_failover",
    },
  },
  // 9. Resource Catalog Review
  {
    name: "cf_resource_catalog_review",
    arguments: {
      account_id: ACCOUNT_ID,
      staleness_threshold_days: 90,
    },
  },
  // 10. Model Catalog Explorer
  {
    name: "cf_model_catalog_explorer",
    arguments: {
      account_id: ACCOUNT_ID,
      task_type: "Text Generation",
      per_page: 5,
    },
  },
  // 11. Weekly Threat Landscape
  {
    name: "cf_weekly_threat_landscape",
    arguments: {
      date_range: "7d",
      top_limit: 5,
    },
  },
  // 12. Alert Policy Audit
  {
    name: "cf_alert_policy_audit",
    arguments: {
      account_ids: [ACCOUNT_ID],
      history_days: 7,
    },
  },
  // 13. Gateway Rule Audit
  {
    name: "cf_gateway_rule_audit",
    arguments: {
      account_id: ACCOUNT_ID,
    },
  },
  // 14. Storage Usage Analysis
  {
    name: "cf_storage_usage_analysis",
    arguments: {
      account_id: ACCOUNT_ID,
    },
  },
  // 15. Vector Index Audit
  {
    name: "cf_vector_index_audit",
    arguments: {
      account_id: ACCOUNT_ID,
    },
  },
  // 16. Image Variant Audit
  {
    name: "cf_image_variant_audit",
    arguments: {
      account_id: ACCOUNT_ID,
      proposed_variant_names: ["thumb", "hero"],
    },
  },
  // 17. Worker Dependency Diagnosis
  {
    name: "cf_worker_dependency_diagnosis",
    arguments: {
      script_name: "acme-api-router",
      timeframe: "24h",
    },
  },
  // 18. Monetization Health Check
  {
    name: "cf_monetization_health_check",
    arguments: {
      account_id: ACCOUNT_ID,
      zone_ids: [ZONE_ID],
    },
  },
  // 19. Firewall Effectiveness Audit
  {
    name: "cf_firewall_effectiveness_audit",
    arguments: {
      account_id: ACCOUNT_ID,
      dns_firewall_id: "test-cluster",
    },
  },
  // 20. Credential Rotation Audit
  {
    name: "cf_credential_rotation_audit",
    arguments: {
      account_id: ACCOUNT_ID,
      credential_name: "DEPLOY_TOKEN",
    },
  },
];

// === Types ===
interface RequestResult {
  id: number;
  toolName: string;
  durationMs: number;
  success: boolean;
  isError: boolean; // MCP isError flag (tool executed but returned error content)
  hasContent: boolean;
  error?: string;
}

// === Main ===
async function main(): Promise<void> {
  console.log("=".repeat(70));
  console.log("Cloudflare MCP Server — Concurrency/Load Test");
  console.log("=".repeat(70));
  console.log(`Tools to call: ${toolCalls.length}`);
  console.log(`Timeout per request: ${TIMEOUT_MS}ms`);
  console.log();

  // Spawn MCP server
  const cfToken = process.env["CLOUDFLARE_API_TOKEN"];
  if (!cfToken) {
    console.error("ERROR: CLOUDFLARE_API_TOKEN environment variable is required.");
    process.exit(1);
  }

  console.log("Spawning MCP server...");
  const server = spawn("npx", ["tsx", resolve(__dirname, "mcp-stdio.ts")], {
    cwd: __dirname,
    env: {
      ...process.env,
      CLOUDFLARE_API_TOKEN: cfToken,
      HUGR_DEV_MODE: "true",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  // Wait for startup
  await waitForStartup(server);
  console.log("Server started.\n");

  // Create line reader for stdout
  const rl = createInterface({ input: server.stdout! });
  const pendingResponses = new Map<
    number,
    { resolve: (line: string) => void; timer: NodeJS.Timeout }
  >();

  rl.on("line", (line) => {
    try {
      const parsed = JSON.parse(line);
      const id = parsed.id;
      if (id !== undefined && pendingResponses.has(id)) {
        const entry = pendingResponses.get(id)!;
        clearTimeout(entry.timer);
        pendingResponses.delete(id);
        entry.resolve(line);
      }
    } catch {
      // Ignore non-JSON lines
    }
  });

  // Step 1: Initialize
  console.log("Initializing MCP connection...");
  const initResponse = await sendAndWait(
    server,
    pendingResponses,
    { jsonrpc: "2.0", method: "initialize", id: 0 },
    0,
  );
  const initParsed = JSON.parse(initResponse);
  if (!initParsed.result?.serverInfo) {
    console.error("ERROR: Initialize failed:", initResponse);
    cleanup(server, rl);
    process.exit(1);
  }
  console.log(
    `Connected to ${initParsed.result.serverInfo.name} v${initParsed.result.serverInfo.version}\n`,
  );

  // Step 2: Send all 20 tool calls concurrently
  console.log(`Sending ${toolCalls.length} concurrent tool calls...\n`);
  const startAll = Date.now();

  const promises = toolCalls.map((tool, i) => {
    const id = i + 1;
    const request = {
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        name: tool.name,
        arguments: tool.arguments,
      },
      id,
    };

    const start = Date.now();
    return sendAndWait(server, pendingResponses, request, id).then(
      (response): RequestResult => {
        const duration = Date.now() - start;
        try {
          const parsed = JSON.parse(response);
          if (parsed.error) {
            return {
              id,
              toolName: tool.name,
              durationMs: duration,
              success: true, // Server responded correctly with MCP error
              isError: true,
              hasContent: false,
              error: parsed.error.message,
            };
          }
          return {
            id,
            toolName: tool.name,
            durationMs: duration,
            success: true,
            isError: parsed.result?.isError ?? false,
            hasContent:
              Array.isArray(parsed.result?.content) &&
              parsed.result.content.length > 0,
          };
        } catch {
          return {
            id,
            toolName: tool.name,
            durationMs: duration,
            success: false,
            isError: true,
            hasContent: false,
            error: "Invalid JSON response",
          };
        }
      },
      (err): RequestResult => {
        const duration = Date.now() - start;
        return {
          id,
          toolName: tool.name,
          durationMs: duration,
          success: false,
          isError: true,
          hasContent: false,
          error: err instanceof Error ? err.message : String(err),
        };
      },
    );
  });

  const results = await Promise.all(promises);
  const totalDuration = Date.now() - startAll;

  // Step 3: Report results
  console.log("-".repeat(70));
  console.log("INDIVIDUAL RESULTS:");
  console.log("-".repeat(70));
  console.log(
    `${"#".padStart(3)} | ${"Tool".padEnd(42)} | ${"Time".padStart(7)} | Status`,
  );
  console.log("-".repeat(70));

  for (const r of results) {
    const status = !r.success
      ? "CRASH"
      : r.hasContent
        ? "OK"
        : r.error
          ? `ERR: ${r.error.slice(0, 30)}`
          : "EMPTY";
    console.log(
      `${String(r.id).padStart(3)} | ${r.toolName.padEnd(42)} | ${String(r.durationMs + "ms").padStart(7)} | ${status}`,
    );
  }

  // Step 4: Statistics
  const durations = results.map((r) => r.durationMs).sort((a, b) => a - b);
  const validResponses = results.filter((r) => r.success);
  const successfulData = results.filter((r) => r.success && r.hasContent);
  const errors = results.filter((r) => !r.success);
  const apiErrors = results.filter(
    (r) => r.success && !r.hasContent && r.error,
  );
  const over30s = results.filter((r) => r.durationMs > TIMEOUT_MS);

  const avg = Math.round(
    durations.reduce((a, b) => a + b, 0) / durations.length,
  );
  const p50 = durations[Math.floor(durations.length * 0.5)]!;
  const p95 = durations[Math.floor(durations.length * 0.95)]!;
  const p99 = durations[Math.floor(durations.length * 0.99)]!;
  const max = durations[durations.length - 1]!;

  console.log("\n" + "=".repeat(70));
  console.log("LOAD TEST RESULTS SUMMARY");
  console.log("=".repeat(70));
  console.log(`Total requests:          ${results.length}`);
  console.log(`Valid MCP responses:     ${validResponses.length}/${results.length} (${((validResponses.length / results.length) * 100).toFixed(1)}%)`);
  console.log(`Successful with data:    ${successfulData.length}/${results.length}`);
  console.log(`API errors (no data):    ${apiErrors.length}/${results.length}`);
  console.log(`Crashes/timeouts:        ${errors.length}/${results.length}`);
  console.log(`Over ${TIMEOUT_MS / 1000}s threshold:     ${over30s.length}/${results.length}`);
  console.log();
  console.log("LATENCY:");
  console.log(`  Average:               ${avg}ms`);
  console.log(`  P50:                   ${p50}ms`);
  console.log(`  P95:                   ${p95}ms`);
  console.log(`  P99:                   ${p99}ms`);
  console.log(`  Max:                   ${max}ms`);
  console.log(`  Total wall-clock:      ${totalDuration}ms`);
  console.log();

  // Verdict
  const passed =
    validResponses.length === results.length &&
    over30s.length === 0 &&
    errors.length === 0;

  if (passed) {
    console.log("VERDICT: PASS — All 20 requests returned valid MCP responses, no crashes, no timeouts.");
  } else {
    console.log("VERDICT: FAIL");
    if (errors.length > 0)
      console.log(`  - ${errors.length} crash/timeout(s)`);
    if (over30s.length > 0)
      console.log(`  - ${over30s.length} request(s) exceeded 30s`);
    if (validResponses.length < results.length)
      console.log(
        `  - ${results.length - validResponses.length} invalid response(s)`,
      );
  }

  console.log("=".repeat(70));

  cleanup(server, rl);
  process.exit(passed ? 0 : 1);
}

// === Helpers ===

function sendAndWait(
  server: ChildProcess,
  pending: Map<
    number,
    { resolve: (line: string) => void; timer: NodeJS.Timeout }
  >,
  request: Record<string, unknown>,
  id: number,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout after ${TIMEOUT_MS}ms`));
    }, TIMEOUT_MS);

    pending.set(id, { resolve, timer });
    server.stdin!.write(JSON.stringify(request) + "\n");
  });
}

function waitForStartup(server: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Server startup timeout"));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      if (text.includes("84 tools")) {
        clearTimeout(timeout);
        server.stderr!.off("data", onData);
        resolve();
      }
    };
    server.stderr!.on("data", onData);

    server.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    server.on("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited with code ${code}`));
    });
  });
}

function cleanup(server: ChildProcess, rl: Interface): void {
  rl.close();
  server.stdin!.end();
  server.kill("SIGTERM");
}

main().catch((err) => {
  console.error("Load test crashed:", err);
  process.exit(1);
});
