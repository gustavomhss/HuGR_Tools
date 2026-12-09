// Machine copy of SKILL.md rules — injected into every response (see SKILL.md, kept in sync by test).
import type { SkillSpec } from "@hugr-datadog/shared/protocol";

export const skill: SkillSpec = {
  name: "aws_ec2_security_group_audit",
  version: "1.0.0",
  path: "packages/aws-ec2/src/tools/tl_security_group_audit/SKILL.md",
  always: [
    "Report the headline numbers verbatim: N permissive rules, risk score now, residual risk after the ranked fixes.",
    "Never revoke or delete without explicit human approval; every next_action with mutating=true is a proposal.",
    "Fix in next_actions order: each expected_score_after is the cumulative residual risk if all previous fixes are applied.",
  ],
  byVerdict: {
    critical_exposure: ["Critical exposure: an admin/data port or all traffic is open to the internet on an ENI with a public IP — escalate now."],
    overly_permissive: ["Permissive but not internet-critical: batch the fixes into one change window."],
    hygiene_only: ["Only hygiene issues (unused groups / references): low urgency, but delete unused groups so they are not reattached."],
    clean: ["Clean: no rule crosses the permissive threshold; memory will flag rules added later."],
    inconclusive: ["DescribeSecurityGroups failed: no verdict possible — fix ec2:DescribeSecurityGroups permission and re-run."],
  },
  byTag: {
    admin: ["SSH/RDP open to the internet: prefer SSM Session Manager (no inbound port) over a narrower CIDR."],
    all_traffic: ["All-traffic ingress: replace with explicit ports that reference the caller's security group, not a CIDR."],
    traffic_observed: ["Public traffic was observed on this port: restrict to the observed client ranges instead of closing outright."],
    traffic_idle: ["No public traffic observed in the flow-log window: the rule can be revoked with minimal blast radius."],
    flow_logs_missing: ["Flow logs unavailable: traffic evidence is unknown, so say that idle-vs-used could not be proven."],
    eni_unknown: ["ENI lookup failed: exposure (public vs private) is unknown and every group is treated as attached-private."],
    cross_account: ["Cross-account or peered SG references extend trust to another account — confirm the owner still needs it."],
  },
  interpret: [
    "decision.score is the account risk 0-100 = 100 × (1 − Π(1 − 0.7 × rule_risk/100)) over ingress rules.",
    "rule intrinsic = 100 × source breadth × port sensitivity; risk = intrinsic × exposure (public 1.0 / private 0.5 / unattached 0.2) × traffic (observed 1.2 / idle 0.9 / unknown 1.0).",
    "residual_risk is the score after the recommended fix for that rule; decision.counts.residual_risk is the account score after all fixes.",
    "onset is the first public flow accepted on a permissive rule (flow logs) or, without flow logs, when this tool first saw the rule (memory).",
  ],
};
