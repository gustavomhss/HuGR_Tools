// Machine copy of SKILL.md rules — injected into every response (see SKILL.md, kept in sync by test).
import type { SkillSpec } from "@hugr-datadog/shared/protocol";

export const skill: SkillSpec = {
  name: "aws_ec2_instance_health_triage",
  version: "1.0.0",
  path: "packages/aws-ec2/src/tools/tl_instance_health_triage/SKILL.md",
  always: [
    "Act on decision.verdict + findings.root_cause, not on raw metrics; quote decision.score and decision.confidence when reporting.",
    "Never run a mutating next_action (mutating=true) without explicit human approval; the tool itself is read-only.",
    "If degraded is non-empty, say which sources were missing and that confidence was lowered accordingly.",
  ],
  byVerdict: {
    impaired: ["Status checks are failing: prefer replacement (ASG set-instance-health) or stop/start over reboot when the system check failed."],
    degraded: ["Instance is up but constrained: confirm the saturating resource before resizing; do not restart a healthy-but-busy instance."],
    at_risk: ["No outage yet: schedule the remediation before scheduled_event_deadline in impact.blast_radius."],
    not_running: ["Read StateReason before restarting; a Spot interruption or user-initiated stop must not be 'fixed' by starting it."],
    inconclusive: ["Every anchor source failed: fix permissions (see degraded) and re-run before drawing any conclusion."],
    healthy: ["Healthy: report the baseline and stop; re-run later to get memory deltas."],
  },
  byTag: {
    hardware_system: ["System check failure = AWS host problem: a reboot stays on the same host; stop/start migrates (EBS-backed only)."],
    scheduled_retirement: ["Scheduled retirement/stop: stop/start before NotBefore to choose the timing yourself."],
    guest_os: ["Instance check failure with a healthy system check = guest problem: read console output first, then reboot."],
    cpu_credit_exhaustion: ["Burstable credits exhausted: switch to unlimited or a fixed-performance family; this is a cost decision—show surplus_charged."],
    resource_saturation: ["Saturation: correlate with Datadog process/memory data before resizing."],
    ebs_storage: ["EBS issue: check volume status and burst balance; gp2→gp3 removes burst dependence."],
    network: ["Network signal: check SG/NACL/route changes around onset.first_breach_at before touching the instance."],
    datadog: ["Datadog join missing: CloudWatch alone cannot see memory/disk inside the guest—say so."],
  },
  interpret: [
    "decision.score is a health score 0-100 (100 = healthy).",
    "causes[].score is noisy-OR evidence strength 0-1; >=0.5 is actionable, >=0.8 is strong.",
    "onset.first_breach_at is the first breaching period of the root-cause signal (or AWS ImpairedSince).",
    "memory.deltas compare against the previous run for this instance; memory.baseline is an EWMA of prior runs.",
  ],
};
