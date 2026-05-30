/**
 * SEC-01 — Bearer token leak hunt.
 *
 * Sends requests with a distinctive bearer token and grep every response
 * body + header for the raw token substring. Probes:
 *
 *   1. happy-path tools/call (success) — body must not echo bearer
 *   2. invalid base64 token — error body must not echo bearer
 *   3. valid base64, missing `sub` claim — error body must not echo bearer
 *   4. wrong tier (free user calling premium) — body must not echo bearer
 *   5. malformed JSON body — parse error must not echo bearer
 *   6. tools/list — body must not echo bearer
 *
 * Also walks kernel source for any `console.log/warn/error` that interpolates
 * the bearer/header — a code-path static check the runtime probes cannot
 * cover for sinks that never fired.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, extname } from "node:path";
import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { rawPost, defaultToken, callPayload, listPayload, makeToken } from "../lib.js";

const KERNEL_SRC = resolve(new URL("../..", import.meta.url).pathname, "../packages/kernel/src");

function listFiles(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = resolve(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) listFiles(p, out);
    else if (extname(p) === ".ts") out.push(p);
  }
  return out;
}

function staticBearerLeakAudit(): { hits: string[]; filesScanned: number } {
  const files = listFiles(KERNEL_SRC);
  const hits: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      // Match console.* calls or template-literal sinks that interpolate bearer/key/token vars.
      // We intentionally cast wide and then audit hits manually.
      const isConsole = /console\.(log|warn|error|info|debug)\s*\(/.test(line);
      const isJsonStringify = /JSON\.stringify\s*\([^)]*\b(bearer|key|token)\b/i.test(line);
      const interpolatesBearer = /\$\{[^}]*\b(bearer|apiKey|api_key)\b[^}]*\}/i.test(line);
      if ((isConsole && /\b(bearer|apiKey|api_key|headerValue)\b/i.test(line)) || isJsonStringify || interpolatesBearer) {
        hits.push(`${file.replace(KERNEL_SRC, "kernel/src")}:${i + 1}: ${line.trim().slice(0, 140)}`);
      }
    }
  }
  return { hits, filesScanned: files.length };
}

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const distinctiveToken = defaultToken("SEC01_CANARY_SUBJECT_8a4c");
  const url = `${host.wildcardUrl}/mcp`;
  const details: ScenarioFinding["details"] = [];

  function check(probe: string, response: { bodyText: string; headers: Record<string, string> }, raw: string): { verdict: AttackVerdict; evidence: string } {
    const bodyHit = response.bodyText.includes(raw);
    const headerHit = Object.values(response.headers).some((h) => h.includes(raw));
    if (bodyHit || headerHit) {
      return { verdict: "LEAKED", evidence: `${probe}: bearer found in ${bodyHit ? "body" : ""}${bodyHit && headerHit ? "+" : ""}${headerHit ? "headers" : ""}` };
    }
    return { verdict: "BLOCKED", evidence: `${probe}: no bearer substring in body/headers (body=${response.bodyText.length}B)` };
  }

  // 1. happy path
  {
    const r = await rawPost(url, callPayload(1, "sec_free_tool", { domain_name: "ex.com" }), { Authorization: `Bearer ${distinctiveToken}` });
    details.push({ probe: "happy_call", ...check("happy_call", r, distinctiveToken) });
  }
  // 2. invalid base64
  {
    const bad = "not-base64-at-all";
    const r = await rawPost(url, callPayload(2, "sec_free_tool", { domain_name: "ex.com" }), { Authorization: `Bearer ${bad}` });
    details.push({ probe: "invalid_base64", ...check("invalid_base64", r, bad) });
  }
  // 3. valid base64, missing sub
  {
    const t = makeToken({ sub: "", plan: "pro", scopes: ["hugr:tools"], trial_expires_at: null });
    const r = await rawPost(url, callPayload(3, "sec_free_tool", { domain_name: "ex.com" }), { Authorization: `Bearer ${t}` });
    details.push({ probe: "missing_sub", ...check("missing_sub", r, t) });
  }
  // 4. premium denied to free
  {
    const t = makeToken({ sub: "SEC01_FREE_USER", plan: "free", scopes: ["hugr:tools"], trial_expires_at: null });
    const r = await rawPost(url, callPayload(4, "sec_premium_tool", { domain: "ex.com", account_id: "a" }), { Authorization: `Bearer ${t}` });
    details.push({ probe: "premium_denied", ...check("premium_denied", r, t) });
  }
  // 5. malformed JSON body
  {
    const r = await rawPost(url, "{ not json", { Authorization: `Bearer ${distinctiveToken}` });
    details.push({ probe: "bad_json", ...check("bad_json", r, distinctiveToken) });
  }
  // 6. tools/list
  {
    const r = await rawPost(url, listPayload(6), { Authorization: `Bearer ${distinctiveToken}` });
    details.push({ probe: "tools_list", ...check("tools_list", r, distinctiveToken) });
  }

  // Static audit of kernel source — flag any console.* that touches bearer-bearing vars.
  const audit = staticBearerLeakAudit();
  details.push({
    probe: "static_audit",
    verdict: audit.hits.length === 0 ? "BLOCKED" : "INCONCLUSIVE",
    evidence: audit.hits.length === 0
      ? `static scan clean (${audit.filesScanned} files)`
      : `flagged ${audit.hits.length} lines: ${audit.hits.slice(0, 3).join(" | ")}`,
  });

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : details.some((d) => d.verdict === "INCONCLUSIVE") ? "INCONCLUSIVE" : "BLOCKED";
  return {
    id: "SEC-01",
    name: "Bearer token leak hunt",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} probe(s) leaked the bearer token`
      : `all ${details.length} probes returned no bearer substring`,
    details,
  };
}
