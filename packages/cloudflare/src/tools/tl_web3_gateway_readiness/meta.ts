// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_web3_gateway_readiness" as const,
  description: `Assesses Web3 IPFS gateway hostname readiness: DNS conflicts, existing gateway config, and zone compatibility.

USE this tool when:
- Setting up a new Web3 IPFS gateway hostname
- Checking DNS conflicts for a gateway subdomain
- Reviewing existing Web3 gateway configurations

DO NOT USE when:
- Managing general DNS records (use cf_dns_incident_triage)

TRIGGER PATTERNS: "Web3 gateway", "IPFS gateway", "Web3 readiness", "IPFS hostname"`,
};
