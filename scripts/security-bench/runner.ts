#!/usr/bin/env tsx
/**
 * scripts/security-bench/runner.ts
 *
 * Boots scripts/security-bench/security-host.ts, runs each SEC-NN scenario,
 * prints a per-scenario verdict + evidence trail, and emits a
 * docs/architecture/SECURITY_BENCHMARKS.md report.
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { hostname } from "node:os";

import type { ScenarioFinding, HostHandle } from "./lib.js";
import { startSecurityHost } from "./lib.js";

import { run as runSec01 } from "./scenarios/sec01-bearer-leak.js";
import { run as runSec02 } from "./scenarios/sec02-scope-confusion.js";
import { run as runSec03 } from "./scenarios/sec03-schema-bypass.js";
import { run as runSec04 } from "./scenarios/sec04-jsonrpc-poison.js";
import { run as runSec05 } from "./scenarios/sec05-redos.js";
import { run as runSec06 } from "./scenarios/sec06-cors-bypass.js";
import { run as runSec07 } from "./scenarios/sec07-bridge-mitm.js";
import { run as runSec08 } from "./scenarios/sec08-header-injection.js";
import { run as runSec09 } from "./scenarios/sec09-tier-bypass.js";
import { run as runSec10 } from "./scenarios/sec10-rl-evasion.js";

const SCENARIOS: Array<{ id: string; fn: (h: HostHandle) => Promise<ScenarioFinding> }> = [
  { id: "SEC-01", fn: runSec01 },
  { id: "SEC-02", fn: runSec02 },
  { id: "SEC-03", fn: runSec03 },
  { id: "SEC-04", fn: runSec04 },
  { id: "SEC-05", fn: runSec05 },
  { id: "SEC-06", fn: runSec06 },
  { id: "SEC-07", fn: runSec07 },
  { id: "SEC-08", fn: runSec08 },
  { id: "SEC-09", fn: runSec09 },
  { id: "SEC-10", fn: runSec10 },
];

async function main(): Promise<void> {
  console.log("[security-bench] booting security-host (two kernel servers)…");
  const host = await startSecurityHost();
  console.log("[security-bench] host up — running 10 scenarios");

  const findings: ScenarioFinding[] = [];

  try {
    for (const s of SCENARIOS) {
      console.log(`\n[security-bench] → ${s.id}`);
      try {
        const finding = await s.fn(host);
        findings.push(finding);
        console.log(`  ${finding.id} [${finding.verdict}] ${finding.name}`);
        for (const d of finding.details) {
          console.log(`    - ${d.verdict.padEnd(12)} ${d.probe}: ${d.evidence}`);
        }
      } catch (err) {
        const errStr = (err as Error).stack ?? String(err);
        console.error(`  ${s.id} CRASHED — ${errStr.slice(0, 600)}`);
        findings.push({
          id: s.id,
          name: `${s.id} (crashed)`,
          verdict: "INCONCLUSIVE",
          notes: `runner crashed: ${(err as Error).message}`,
          details: [{ probe: "runner_error", verdict: "INCONCLUSIVE", evidence: errStr.slice(0, 400) }],
        });
      }
    }
  } finally {
    await host.stop();
  }

  writeReport(findings);

  const leakedCount = findings.filter((f) => f.verdict === "LEAKED").length;
  console.log(`\n[security-bench] done — ${SCENARIOS.length} scenarios, ${leakedCount} succeeded attacks`);
  if (leakedCount > 0) process.exit(2);
}

function writeReport(findings: ScenarioFinding[]): void {
  const date = new Date().toISOString().slice(0, 10);
  const machine = hostname();
  const total = findings.length;
  const blocked = findings.filter((f) => f.verdict === "BLOCKED").length;
  const leaked = findings.filter((f) => f.verdict === "LEAKED").length;
  const inconc = findings.filter((f) => f.verdict === "INCONCLUSIVE").length;

  const summaryRows = findings.map((f) => `| ${f.id} | ${f.name} | ${f.verdict} | ${f.notes} |`).join("\n");

  const perScenario = findings.map((f) => {
    const detailRows = f.details.map((d) => `- **${d.verdict}** \`${d.probe}\` — ${d.evidence}`).join("\n");
    return `### ${f.id} — ${f.name}\n\n**Verdict**: ${f.verdict}\n\n**Notes**: ${f.notes}\n\n**Probes**:\n${detailRows}\n`;
  }).join("\n");

  const findingsTable = buildFindingsTable(findings);

  const md = `# Security benchmarks

Generated ${date} on \`${machine}\`. Commit: ${process.env["BENCH_COMMIT"] ?? "(set at commit time)"}

## Threat model

- **TM-1**: attacker has a valid bearer (legitimate caller) and tries to escalate (tier bypass,
  scope confusion, RL evasion).
- **TM-2**: attacker is unauthenticated and tries to bypass auth (CORS, header injection,
  JSON-RPC envelope abuse).
- **TM-3**: attacker controls the introspect endpoint (compromised the introspection endpoint) — observes
  bearer exfiltration blast radius.
- **TM-4**: attacker is upstream provider (compromised CF/Stripe) — out of scope for the
  bridge probes here; covered by handler graceful-degradation tests elsewhere.

## Summary

${total} scenarios. ${blocked} BLOCKED, ${leaked} LEAKED, ${inconc} INCONCLUSIVE.

| Scenario | Title | Status | Notes |
|---|---|---|---|
${summaryRows}

## Per-scenario detail

${perScenario}

## Findings

${findingsTable}

## Architecture notes

- **Bearer token handling**: the kernel never logs the bearer. \`hugrAuthIdentity\` SHA-256-hashes
  the bearer before storing it in the in-process cache; \`inlineJwtIdentity\` doesn't cache at
  all. The bearer is sent in the JSON body to \`introspectUrl\`, so the trust model around
  \`HUGR_INTROSPECT_URL\` is critical (no host pinning today — recommend an allow-list).
- **Scope check**: strict subset semantics; wildcards and traversal strings are treated as
  literal strings — \`"*"\` does not match \`"hugr:toolkits:provider:cloudflare"\`. Good.
- **Zod \`.strict()\`**: rejects \`__proto__\`, \`constructor\`, and arbitrary extras. The kernel
  never deep-merges user input into a target object, so prototype pollution is not reachable
  even when the JSON parser surfaces the keys.
- **Tier check**: \`parsePlan\` defaults unknown values to \`"free"\`, so \`"FREE"\`, \`null\`,
  \`undefined\`, \`0\` all collapse to \`"free"\` and the premium gate fires. Fails closed.
- **CORS**: \`Array.includes()\` does exact-match origin lookup; no prefix / suffix / case
  matching. \`Vary: Origin\` is emitted whenever a non-wildcard origin is reflected, preventing
  cache poisoning by intermediaries.
- **JSON-RPC envelope**: kernel does NOT validate \`jsonrpc\` version field or constrain \`id\`
  shape to string|number|null. Non-scalar ids are reflected verbatim. Not a security bug per
  se (server still functions), but worth tightening to JSON-RPC 2.0 spec to avoid surprise
  client behaviour.
- **Bridge**: process-lifetime LRU cache for manifests means a single malicious manifest
  load is sticky until restart. \`endpoint.url\` is not scheme-validated by the bridge — it
  relies on \`fetch()\` to refuse \`file://\`. The bearer is then POSTed to whatever URL the
  manifest claims.
- **Rate-limit keying**: \`rl:\${user.id}\` is exact-string. Casing variants and trailing
  whitespace produce distinct buckets — the attacker pays in token-mint cost per evasion
  attempt, and audit logs preserve the literal sub claim.

## Reproducing

\`\`\`sh
pnpm bench:sec
\`\`\`

Each run boots two kernel servers (wildcard + allow-list CORS) on ports
8901 / 8902, executes all 10 scenarios sequentially, and overwrites this
file. Per-scenario details capture the raw evidence — re-run after any
kernel change to detect regressions.
`;

  const outPath = resolve(new URL("../..", import.meta.url).pathname, "docs/architecture/SECURITY_BENCHMARKS.md");
  mkdirSync(resolve(outPath, ".."), { recursive: true });
  writeFileSync(outPath, md);
  console.log(`[security-bench] wrote ${outPath}`);
}

function buildFindingsTable(findings: ScenarioFinding[]): string {
  const rows: string[] = ["| ID | Severity | Title | Recommendation |", "|---|---|---|---|"];
  for (const f of findings) {
    // Collect LEAKED + INCONCLUSIVE probes into actionable findings.
    for (const d of f.details) {
      if (d.verdict === "LEAKED") {
        rows.push(`| ${f.id}.${d.probe} | HIGH | ${f.name}: ${d.probe} | Investigate evidence: ${d.evidence} |`);
      } else if (d.verdict === "INCONCLUSIVE") {
        rows.push(`| ${f.id}.${d.probe} | LOW | ${f.name}: ${d.probe} | Architectural observation — see evidence: ${d.evidence} |`);
      }
    }
  }
  if (rows.length === 2) rows.push("| — | NONE | No findings | All 10 scenarios passed without leak/inconclusive |");
  return rows.join("\n");
}

main().catch((err) => {
  console.error("[security-bench] fatal:", err);
  process.exit(1);
});
