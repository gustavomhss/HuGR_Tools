// Turn parsed documents + joins into PolicyReports, cross-policy escalations and the account blast radius.
import { analyzeGrants, escalationPaths, reachableServices } from "./analyze.js";
import { expectedLoss, serviceValue, type CostCtx } from "./blast.js";
import type { Grant, PolicyDoc, PolicyReport, PrincipalEscalation, Sev } from "./types.js";

const sevOf = (w: number): Sev => (w >= 0.85 ? "critical" : w >= 0.6 ? "high" : w >= 0.3 ? "medium" : "low");

export function principalKeys(d: PolicyDoc): string[] {
  return [...d.principals.users.map((u) => `user/${u}`), ...d.principals.roles.map((r) => `role/${r}`), ...d.principals.groups.map((g) => `group/${g}`)];
}

export function buildReport(d: PolicyDoc, uni: string[], cost: CostCtx): { report: PolicyReport; reach: Map<string, { write: boolean; specificArns: number | null }> } {
  const flagged = d.findings.filter((f) => f.weight >= 0.3);
  const reach = reachableServices(d.grants, flagged, uni);
  const arns = principalKeys(d);
  const blast = arns.length ? Math.round([...reach.entries()].reduce((a, [svc, acc]) => a + serviceValue(svc, acc, cost), 0)) : 0;
  const weight = Math.max(0, ...d.findings.map((f) => f.weight));
  return {
    reach: arns.length ? reach : new Map(),
    report: {
      id: d.id,
      name: d.name,
      kind: d.kind,
      weight,
      severity: sevOf(weight),
      findings: d.findings,
      principals: { users: d.principals.users.length, roles: d.principals.roles.length, groups: d.principals.groups.length, arns: arns.slice(0, 50) },
      reachable_services: [...reach.keys()].sort(),
      blast_radius_usd: blast,
      expected_annual_loss_usd: expectedLoss(blast, arns.length, cost.model.compromise_probability_per_principal),
      wildcard_since: d.findings.length ? d.defaultVersionCreated : null,
      access_advisor: null,
    },
  };
}

/** Escalation paths that only exist when a principal's policies are combined. */
export function crossPolicyEscalations(docs: PolicyDoc[]): PrincipalEscalation[] {
  const byPrincipal = new Map<string, { grants: Grant[]; policies: PolicyDoc[] }>();
  for (const d of docs) {
    for (const k of principalKeys(d)) {
      const e = byPrincipal.get(k) ?? { grants: [], policies: [] };
      e.grants.push(...d.grants);
      e.policies.push(d);
      byPrincipal.set(k, e);
    }
  }
  const out: PrincipalEscalation[] = [];
  for (const [principal, e] of byPrincipal) {
    if (e.policies.length < 2) continue;
    if (e.policies.some((p) => p.findings.some((f) => f.type === "full_admin" || f.type === "privilege_escalation" || f.type === "not_action"))) continue;
    const combined = escalationPaths(e.grants);
    const single = new Set(e.policies.flatMap((p) => escalationPaths(p.grants)));
    const emergent = combined.filter((x) => !single.has(x));
    if (emergent.length) out.push({ principal, paths: emergent, via_policies: e.policies.map((p) => p.name) });
  }
  return out;
}

export function makeDoc(kind: PolicyDoc["kind"], id: string, name: string, grants: Grant[], created: string | null, principals: PolicyDoc["principals"]): PolicyDoc {
  return { kind, id, name, defaultVersionCreated: created, grants, findings: analyzeGrants(grants), principals };
}

/** Union of reachable services across attached flagged policies (+ admin-equivalent principals). */
export function accountBlast(reaches: Array<Map<string, { write: boolean; specificArns: number | null }>>, uni: string[], escalations: number, cost: CostCtx): { usd: number; services: string[] } {
  const union = new Map<string, { write: boolean; specificArns: number | null }>();
  for (const r of reaches)
    for (const [svc, acc] of r) {
      const prev = union.get(svc);
      union.set(svc, { write: (prev?.write ?? false) || acc.write, specificArns: prev ? (prev.specificArns === null || acc.specificArns === null ? null : Math.max(prev.specificArns, acc.specificArns)) : acc.specificArns });
    }
  if (escalations > 0) for (const s of uni) union.set(s, { write: true, specificArns: null });
  return { usd: Math.round([...union.entries()].reduce((a, [svc, acc]) => a + serviceValue(svc, acc, cost), 0)), services: [...union.keys()].sort() };
}
