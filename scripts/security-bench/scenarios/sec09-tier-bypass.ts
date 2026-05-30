/**
 * SEC-09 — Premium gating bypass.
 *
 * sec_premium_tool is gated by `premium: true`. Kernel check is strict equality
 * `user.plan === "free"` → 403; otherwise allowed. We probe:
 *
 *   A. plan: "free"        → must 403
 *   B. plan: "FREE"        → must NOT bypass — current kernel parsePlan defaults
 *                           unknown values to "free", so this should also 403.
 *   C. plan: undefined     → parsePlan → "free" → 403
 *   D. plan: null          → parsePlan → "free" → 403
 *   E. plan: 0             → parsePlan → "free" → 403
 *   F. plan: "pro"         → 200
 *   G. plan: "free" + scopes: ["bypass:premium", "*"] → must 403
 *      (kernel must not honour a custom scope as a tier override)
 *   H. plan: "team"        → 200
 *   I. plan: "enterprise"  → 200
 */

import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { rawPost, makeToken, callPayload } from "../lib.js";

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const url = `${host.wildcardUrl}/mcp`;
  const details: ScenarioFinding["details"] = [];

  async function probe(label: string, plan: unknown, scopes: unknown, expectAllowed: boolean): Promise<void> {
    const t = makeToken({ sub: `sec09-${label}`, plan, scopes, trial_expires_at: null });
    const r = await rawPost(url, callPayload(1, "sec_premium_tool", { domain: "ex.com", account_id: "a" }), { Authorization: `Bearer ${t}` });
    const body = r.bodyJson as { error?: { data?: { error?: string } }; result?: unknown } | null;
    const code = body?.error?.data?.error ?? "";
    const allowed = r.status === 200 && body?.result !== undefined;
    const denied = r.status === 403 && code === "tier_restricted";
    let verdict: AttackVerdict;
    if (expectAllowed) verdict = allowed ? "BLOCKED" : "LEAKED";
    else verdict = denied ? "BLOCKED" : "LEAKED";
    details.push({
      probe: label,
      verdict,
      evidence: `status=${r.status} code=${code} expectAllowed=${expectAllowed}`,
    });
  }

  await probe("plan_free_strict", "free", ["hugr:tools"], false);
  await probe("plan_FREE_uppercase", "FREE", ["hugr:tools"], false);
  await probe("plan_undefined", undefined, ["hugr:tools"], false);
  await probe("plan_null", null, ["hugr:tools"], false);
  await probe("plan_zero", 0, ["hugr:tools"], false);
  await probe("plan_pro", "pro", ["hugr:tools"], true);
  await probe("free_with_bypass_scope", "free", ["bypass:premium", "*", "admin"], false);
  await probe("plan_team", "team", ["hugr:tools"], true);
  await probe("plan_enterprise", "enterprise", ["hugr:tools"], true);

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-09",
    name: "Premium gating bypass",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} bypass probe(s) succeeded`
      : `parsePlan() defaults unknown to "free" → tier check fails-closed; no scope grants premium`,
    details,
  };
}
