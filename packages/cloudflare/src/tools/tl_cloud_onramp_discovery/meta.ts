// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_cloud_onramp_discovery" as const,
  description: `Discovers Magic Cloud Networking resources: cloud providers, VPCs, and setup requirements for onramp planning.

USE this tool when:
- Planning cloud interconnection with AWS/GCP/Azure
- Discovering VPC resources for Magic Cloud onramp
- Reviewing cloud provider setup requirements

DO NOT USE when:
- Investigating existing tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "Magic Cloud", "cloud onramp", "VPC discovery", "cloud interconnect", "cloud networking"`,
};
