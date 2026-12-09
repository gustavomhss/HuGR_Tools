// Machine copy of SKILL.md rules — injected into every response (see SKILL.md, kept in sync by test).
import type { SkillSpec } from "@hugr-datadog/shared/protocol";

export const skill: SkillSpec = {
  name: "aws_iam_policy_overprivilege_scan",
  version: "1.0.0",
  path: "packages/aws-iam/src/tools/tl_policy_overprivilege_scan/SKILL.md",
  always: [
    "Quote the headline: N policies with wildcards, blast radius $X, risk score, confidence — and always say the $ figure is a cost-model estimate (impact.cost_model.assumptions), not a measured loss.",
    "Never apply a policy change without human approval; create-policy-version / put-*-policy / permissions boundaries are proposals.",
    "Before scoping a policy down, check access_advisor.used so you do not remove a service a workload still calls.",
  ],
  byVerdict: {
    critical_overprivilege: ["Critical: full admin, NotAction, or a privilege-escalation path is attached to live principals — fix these first, in next_actions order."],
    overprivileged: ["Over-privileged but no admin-equivalent path: schedule scoping per policy, starting with the largest blast radius."],
    least_privilege: ["No wildcard or escalation grants found in the scanned scope; mention the scope (Local vs All) when reporting."],
    inconclusive: ["Neither managed nor inline policies could be read: fix iam:ListPolicies / iam:GetPolicyVersion permissions and re-run."],
  },
  byTag: {
    full_admin: ['Action "*" + Resource "*" is account takeover: replace with a scoped version or detach; break-glass roles should require MFA conditions.'],
    not_action: ["Allow + NotAction grants every action not listed (including future services): rewrite as an explicit Allow list."],
    privilege_escalation: ["Privilege-escalation path (e.g. iam:PassRole + ec2:RunInstances): add a permissions boundary or scope PassRole to specific role ARNs with iam:PassedToService."],
    cross_policy: ["Cross-policy escalation: no single policy looks dangerous, the combination on one principal is — fix at the principal (boundary), not per policy."],
    service_wildcard: ["service:* wildcards: replace with the actions Access Advisor / Access Analyzer show as used."],
    access_advisor_missing: ["Access Advisor unavailable: unused-permission evidence is missing — do not claim permissions are unused."],
    inventory_assumed: ["Resource counts were assumed: pass resource_inventory for a defensible $ blast radius."],
  },
  interpret: [
    "decision.score is account risk 0-100 = 100 × (1 − Π(1 − 0.8 × policy_weight × attached)); unattached policies count 30%.",
    "policy weight is the strongest finding: full_admin 1.0, iam:*/sts:*/organizations:* 0.9, escalation 0.9, NotAction 0.85, Action * 0.8; Conditions multiply by 0.6.",
    "blast_radius_usd = Σ reachable resources × per-resource exposure value (cost_model.parameters); expected_annual_loss_usd applies the per-principal compromise probability.",
    "onset.first_breach_at is the CreateDate of the default policy version that introduced the wildcard (when it became effective).",
  ],
};
