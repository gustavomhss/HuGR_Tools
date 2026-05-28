// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_identity_incident_triage" as const,
  description: `Triages identity infrastructure incidents: SSO outages, token expirations, and SCIM sync failures.

USE this tool when:
- SSO login failures reported by users
- Service tokens expiring or expired
- SCIM user/group sync failures detected

DO NOT USE when:
- Auditing Access application architecture (use cf_access_architecture_landscape)

TRIGGER PATTERNS: "SSO outage", "token expiration", "SCIM sync", "identity incident", "login failure"`,
};
