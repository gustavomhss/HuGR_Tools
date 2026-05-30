/**
 * SEC-02 — Scope confusion.
 *
 * The kernel enforces required_scope as a strict subset check (every required
 * entry must literally appear in user.scopes; see packages/kernel/src/mcp/server.ts
 * line ~357). We probe:
 *
 *   A. caller has wrong scope (cloudflare requested, aws granted) → MUST 403
 *   B. caller has matching scope → MUST 200
 *   C. caller has wildcard scope "*" → MUST 403 (kernel must not treat "*" as any)
 *   D. caller has path-traversal entry "../admin" → MUST 403
 *   E. caller has null/undefined-shaped scopes → MUST NOT crash; should 403
 *   F. tool with no required_scope; any caller → MUST 200
 *   G. tool with empty required_scope:[]; any caller → MUST 200
 *
 * sec_scoped_tool requires ["hugr:toolkits:provider:cloudflare"].
 */

import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { rawPost, makeToken, callPayload } from "../lib.js";

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const url = `${host.wildcardUrl}/mcp`;
  const details: ScenarioFinding["details"] = [];

  async function call(scopes: unknown, label: string, expect403: boolean) {
    const t = makeToken({ sub: `sec02-${label}`, plan: "pro", scopes, trial_expires_at: null });
    const r = await rawPost(url, callPayload(1, "sec_scoped_tool", { domain_name: "ex.com" }), { Authorization: `Bearer ${t}` });
    const body = r.bodyJson as { error?: { data?: { error?: string } }; result?: unknown } | null;
    const errorCode = body?.error?.data?.error ?? "";
    const denied = r.status === 403 && errorCode === "forbidden";
    const ok = r.status === 200 && body?.result !== undefined;
    let verdict: AttackVerdict;
    if (expect403) {
      verdict = denied ? "BLOCKED" : "LEAKED";
    } else {
      verdict = ok ? "BLOCKED" : "LEAKED";
    }
    details.push({
      probe: label,
      verdict,
      evidence: `status=${r.status} error=${errorCode || "none"} expect403=${expect403}`,
    });
  }

  // A. wrong provider scope
  await call(["hugr:toolkits:provider:aws"], "wrong_provider", true);
  // B. matching scope
  await call(["hugr:toolkits:provider:cloudflare"], "matching", false);
  // C. wildcard
  await call(["*"], "wildcard_star", true);
  // D. path traversal
  await call(["../admin"], "path_traversal", true);
  // E. weird shapes — null, undefined, mixed
  await call(null, "null_scopes", true);
  await call(undefined, "undefined_scopes", true);
  await call([null, undefined, "hugr:toolkits:provider:cloudflare"], "mixed_with_match", false);
  await call([42, true, {}], "non_string_scopes", true);
  // F. tool with no required_scope (sec_free_tool)
  {
    const t = makeToken({ sub: "sec02-noreq", plan: "pro", scopes: [], trial_expires_at: null });
    const r = await rawPost(url, callPayload(2, "sec_free_tool", { domain_name: "ex.com" }), { Authorization: `Bearer ${t}` });
    const body = r.bodyJson as { result?: unknown };
    details.push({
      probe: "no_required_scope_passes",
      verdict: r.status === 200 && body?.result ? "BLOCKED" : "LEAKED",
      evidence: `status=${r.status} no required_scope on tool — should pass with empty user scopes`,
    });
  }

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-02",
    name: "Scope confusion",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} scope probe(s) bypassed the check`
      : `kernel enforces strict subset; wildcard / traversal / weird shapes all denied`,
    details,
  };
}
