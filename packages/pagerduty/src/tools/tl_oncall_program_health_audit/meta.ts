// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_oncall_program_health_audit" as const,
  description: `Account-wide audit of escalation policy coverage and engineer rotation burden for reliability engineering leads. In compliance_audit mode, classifies all escalation policies as COMPLIANT or NON_COMPLIANT based on escalation rule and target presence. In burden_investigation mode, computes per-engineer on-call shift hours over a configurable lookback window and flags engineers carrying >2x median burden.`,
};
