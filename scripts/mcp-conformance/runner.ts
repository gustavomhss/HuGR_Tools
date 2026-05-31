#!/usr/bin/env tsx
/**
 * scripts/mcp-conformance/runner.ts
 *
 * Runs all 10 MCP 2024-11-05 conformance scenarios against a freshly booted
 * kernel host (see ./host.ts). Outputs a machine + human friendly summary.
 *
 * Usage:
 *   pnpm bench:mcp
 *   # or
 *   tsx scripts/mcp-conformance/runner.ts
 *
 * Env:
 *   MCP_KEEP_HOST=1   leave the kernel running after the runner exits.
 *   MCP_PORT=8788     port for the conformance host (default: 8788).
 */

import { startHost, PRO_TOKEN, type Host } from "./host.js";

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface ScenarioResult {
  pass: boolean;
  checks: Check[];
  findings: string[];
  raw?: unknown;
}

export interface ScenarioContext {
  host: Host;
  token: string;
  post: (url: string, msg: unknown) => Promise<{ status: number; body: any }>;
}

export interface Scenario {
  id: string;
  title: string;
  run(ctx: ScenarioContext): Promise<ScenarioResult>;
}

async function postJson(url: string, msg: unknown, token: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(msg),
  });
  const text = await res.text();
  let body: any = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { __raw_text: text.slice(0, 200) };
    }
  }
  return { status: res.status, body };
}

async function main() {
  const port = parseInt(process.env["MCP_PORT"] ?? "8788", 10);
  const host = await startHost({ port });
  console.log(`[runner] host listening at ${host.url}`);

  const scenarios: Scenario[] = [];
  const modules = [
    "./scenarios/mcp-01-initialize.js",
    "./scenarios/mcp-02-tools-list.js",
    "./scenarios/mcp-03-tools-call-success.js",
    "./scenarios/mcp-04-tools-call-error.js",
    "./scenarios/mcp-05-unknown-method.js",
    "./scenarios/mcp-06-notifications.js",
    "./scenarios/mcp-07-lifecycle.js",
    "./scenarios/mcp-08-real-sdk-client.js",
    "./scenarios/mcp-09-inspector.js",
    "./scenarios/mcp-10-batch.js",
  ];
  for (const m of modules) {
    const mod = await import(m);
    scenarios.push(mod.scenario);
  }

  const results: Array<{ scenario: Scenario; result: ScenarioResult; error?: string }> = [];
  for (const s of scenarios) {
    console.log(`\n=== ${s.id} ${s.title} ===`);
    try {
      const result = await s.run({
        host,
        token: PRO_TOKEN,
        post: (url, msg) => postJson(url, msg, PRO_TOKEN),
      });
      const totalChecks = result.checks.length;
      const passedChecks = result.checks.filter((c) => c.pass).length;
      console.log(`   ${result.pass ? "PASS" : "FAIL"}  (${passedChecks}/${totalChecks} checks)`);
      for (const c of result.checks) {
        const tag = c.pass ? "  ok" : "  FAIL";
        const detail = c.detail ? `  [${c.detail}]` : "";
        console.log(`  ${tag}  ${c.name}${detail}`);
      }
      if (result.findings.length > 0) {
        console.log(`  findings:`);
        for (const f of result.findings) console.log(`    - ${f}`);
      }
      results.push({ scenario: s, result });
    } catch (e: any) {
      console.log(`   ERROR ${e?.message}`);
      results.push({
        scenario: s,
        result: { pass: false, checks: [], findings: [`scenario threw: ${e?.message}`] },
        error: e?.message,
      });
    }
  }

  // Summary
  console.log(`\n${"=".repeat(60)}\nSUMMARY\n${"=".repeat(60)}`);
  for (const r of results) {
    const tag = r.result.pass ? "PASS" : "FAIL";
    const findings = r.result.findings.length;
    console.log(`  ${tag}  ${r.scenario.id}  ${r.scenario.title}${findings ? `  (${findings} findings)` : ""}`);
  }

  const passed = results.filter((r) => r.result.pass).length;
  const total = results.length;
  console.log(`\n  ${passed}/${total} scenarios passed`);

  // Dump JSON for the README/report.
  const summary = {
    sdkVersion: await getSdkVersion(),
    protocolVersion: "2024-11-05",
    scenarios: results.map((r) => ({
      id: r.scenario.id,
      title: r.scenario.title,
      pass: r.result.pass,
      checks: r.result.checks,
      findings: r.result.findings,
      raw: r.result.raw,
      error: r.error,
    })),
  };

  const outPath = `${process.cwd()}/scripts/mcp-conformance/last-run.json`;
  await import("node:fs/promises").then((fs) =>
    fs.writeFile(outPath, JSON.stringify(summary, null, 2)),
  );
  console.log(`\n  wrote ${outPath}`);

  if (!process.env["MCP_KEEP_HOST"]) {
    await host.stop();
    console.log("[runner] host stopped");
  } else {
    console.log("[runner] MCP_KEEP_HOST=1 — leaving host running. Ctrl-C to exit.");
  }

  // Exit non-zero if any scenario failed (excluding findings — findings can be informational).
  process.exit(passed === total ? 0 : 1);
}

async function getSdkVersion(): Promise<string> {
  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const pkg = JSON.parse(
      await fs.readFile(
        path.resolve(
          process.cwd(),
          "node_modules/@modelcontextprotocol/sdk/package.json",
        ),
        "utf8",
      ),
    );
    return pkg.version ?? "unknown";
  } catch {
    // pnpm hoist: try the .pnpm path
    try {
      const fs = await import("node:fs/promises");
      const { glob } = await import("node:fs/promises") as any;
      // fall back: search known location
      const candidates = await fs.readdir("node_modules/.pnpm").catch(() => []);
      const match = (candidates as string[]).find((d) => d.startsWith("@modelcontextprotocol+sdk@"));
      if (match) {
        const pkg = JSON.parse(
          await fs.readFile(`node_modules/.pnpm/${match}/node_modules/@modelcontextprotocol/sdk/package.json`, "utf8"),
        );
        return pkg.version ?? "unknown";
      }
    } catch {}
    return "unknown";
  }
}

main().catch((e) => {
  console.error("[runner] fatal:", e);
  process.exit(2);
});
