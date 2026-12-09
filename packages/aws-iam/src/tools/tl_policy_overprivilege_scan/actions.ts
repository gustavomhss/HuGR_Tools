// next_actions for aws_iam_policy_overprivilege_scan (proposals only — the tool never writes IAM).
import type { NextAction } from "@hugr-datadog/shared/protocol";
import type { PolicyReport, PrincipalEscalation } from "./types.js";

export const RISK_FACTOR = 0.8;
export const FIXED_WEIGHT = 0.1;

/** Account risk 0-100: noisy-OR over policies (unattached count 30%) and cross-policy escalations (0.9). */
export function accountRisk(policies: Array<Pick<PolicyReport, "id" | "weight" | "principals">>, escalations: number, fixed: Set<string> = new Set()): number {
  const ps = policies.map((p) => RISK_FACTOR * (fixed.has(p.id) ? Math.min(p.weight, FIXED_WEIGHT) : p.weight) * (p.principals.arns.length ? 1 : 0.3));
  const es = Array.from({ length: escalations }, () => RISK_FACTOR * 0.9);
  return Math.round(100 * (1 - [...ps, ...es].reduce((acc, x) => acc * (1 - x), 1)));
}

const fileName = (name: string) => `${name.replace(/[^A-Za-z0-9_.-]/g, "_")}.scoped.json`;

export function buildNextActions(reports: PolicyReport[], escalations: PrincipalEscalation[], account: string | null): NextAction[] {
  const acts: NextAction[] = [];
  const fixed = new Set<string>();
  const flagged = reports.filter((r) => r.findings.length && r.weight >= 0.3).sort((a, b) => b.blast_radius_usd - a.blast_radius_usd || b.weight - a.weight);
  for (const r of flagged.slice(0, 6)) {
    fixed.add(r.id);
    const top = r.findings.slice().sort((a, b) => b.weight - a.weight)[0]!;
    const aa = r.access_advisor;
    const aaNote = aa && aa.status === "ok" ? ` Access Advisor: ${aa.unused.length}/${aa.granted} granted services unused; used → ${aa.used.slice(0, 8).join(", ") || "none"}.` : "";
    const scopeHint = aa && aa.status === "ok" && aa.used.length ? ` Start the scoped document from Action [${aa.used.slice(0, 8).map((s) => `"${s}:*"`).join(", ")}] and narrow further.` : "";
    const needsRewrite = r.findings.some((f) => f.type === "full_admin" || f.type === "not_action" || f.type === "action_wildcard");
    if (!needsRewrite && top.type === "privilege_escalation" && r.principals.arns.some((a) => a.startsWith("role/"))) {
      const role = r.principals.arns.find((a) => a.startsWith("role/"))!.slice(5);
      acts.push({ rank: 0, priority: top.severity, action: `Cap ${r.name}'s privilege-escalation paths with a permissions boundary on role ${role}`, why: `${top.detail}; blast radius $${r.blast_radius_usd.toLocaleString("en-US")} (model).${aaNote}`, command: `aws iam put-role-permissions-boundary --role-name ${role} --permissions-boundary arn:aws:iam::${account ?? "<account-id>"}:policy/<boundary-policy>`, api_call: "iam:PutRolePermissionsBoundary", mutating: true, expected_score_after: 0 });
    } else if (r.kind === "managed") {
      acts.push({ rank: 0, priority: top.severity, action: `Publish a scoped default version of ${r.name} (removes ${r.findings.map((f) => f.type).filter((t, i, a) => a.indexOf(t) === i).join(", ")})`, why: `${top.detail}; ${r.principals.arns.length} principal(s); blast radius $${r.blast_radius_usd.toLocaleString("en-US")} (model).${aaNote}${scopeHint}`, command: `aws iam create-policy-version --policy-arn ${r.id} --policy-document file://${fileName(r.name)} --set-as-default`, api_call: "iam:CreatePolicyVersion", mutating: true, expected_score_after: 0 });
    } else {
      const [principal = "", policyName = r.name] = r.id.split("#inline:");
      const isRole = principal.includes(":role/");
      const pname = principal.split("/").pop() ?? principal;
      acts.push({ rank: 0, priority: top.severity, action: `Rewrite inline policy ${policyName} on ${isRole ? "role" : "user"} ${pname} (removes ${r.findings.map((f) => f.type).filter((t, i, a) => a.indexOf(t) === i).join(", ")})`, why: `${top.detail}; blast radius $${r.blast_radius_usd.toLocaleString("en-US")} (model).${aaNote}${scopeHint}`, command: isRole ? `aws iam put-role-policy --role-name ${pname} --policy-name ${policyName} --policy-document file://${fileName(policyName)}` : `aws iam put-user-policy --user-name ${pname} --policy-name ${policyName} --policy-document file://${fileName(policyName)}`, api_call: isRole ? "iam:PutRolePolicy" : "iam:PutUserPolicy", mutating: true, expected_score_after: 0 });
    }
    acts[acts.length - 1]!.expected_score_after = accountRisk(reports, escalations.length, fixed);
  }
  let escFixed = 0;
  for (const e of escalations.slice(0, 3)) {
    escFixed++;
    const [type, name] = e.principal.split("/");
    acts.push({ rank: 0, priority: "critical", action: `Break the cross-policy escalation on ${e.principal}`, why: `no single policy is flagged, but together ${e.via_policies.join(" + ")} grant ${e.paths.slice(0, 3).join(" | ")}`, command: type === "role" ? `aws iam put-role-permissions-boundary --role-name ${name} --permissions-boundary arn:aws:iam::${account ?? "<account-id>"}:policy/<boundary-policy>` : `aws iam put-user-permissions-boundary --user-name ${name} --permissions-boundary arn:aws:iam::${account ?? "<account-id>"}:policy/<boundary-policy>`, api_call: type === "role" ? "iam:PutRolePermissionsBoundary" : "iam:PutUserPermissionsBoundary", mutating: true, expected_score_after: accountRisk(reports, escalations.length - escFixed, fixed) });
  }
  if (flagged.length) {
    const target = flagged.find((r) => r.principals.arns.some((a) => a.startsWith("role/")));
    const role = target?.principals.arns.find((a) => a.startsWith("role/"))?.slice(5);
    acts.push({ rank: 0, priority: "medium", action: "Generate an action-level least-privilege policy from CloudTrail activity (IAM Access Analyzer)", why: "Access Advisor is service-level; Access Analyzer policy generation returns the exact actions used", command: `aws accessanalyzer start-policy-generation --policy-generation-details '{"principalArn":"arn:aws:iam::${account ?? "<account-id>"}:role/${role ?? "<role-name>"}"}' --cloud-trail-details '{"trails":[{"cloudTrailArn":"<trail-arn>","allRegions":true}],"accessRole":"<access-analyzer-service-role-arn>","startTime":"<iso8601-start>"}'`, api_call: "access-analyzer:StartPolicyGeneration", mutating: false });
  }
  if (acts.length === 0) acts.push({ rank: 0, priority: "info", action: "No wildcard or escalation grants — keep this run as the baseline", why: "memory will flag new wildcard policies on the next run", command: "aws iam list-policies --scope Local --only-attached", api_call: "iam:ListPolicies", mutating: false });
  return acts.map((a, i) => ({ ...a, rank: i + 1 }));
}
