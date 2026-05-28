import type { UserOffboardingAuditParams } from "./schema.js";

export type { UserOffboardingAuditParams };

// ─── API response shapes ──────────────────────────────────────────

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  role: string;
  time_zone: string;
  team_ids: string[];
  created_at: string;
}

export interface SessionRecord {
  id: string;
  type: string;
  summary: string;
  created_at: string;
}

export interface OAuthDelegationRecord {
  id: string;
  description: string;
  client_id: string;
  created_at: string;
}

export interface TeamRecord {
  id: string;
  name: string;
  description: string;
  default_role: string;
}

export interface LicenseAllocationRecord {
  user: { id: string; name: string; email: string };
  license: { id: string; name: string };
}

// ─── Derived types ────────────────────────────────────────────────

export interface VerificationResult {
  status: "DELETED" | "ACTIVE" | "UNKNOWN";
  message: string;
}

export interface AuditReport {
  profile: UserRecord;
  sessions: SessionRecord[];
  session_count: number;
  oauth_delegations: OAuthDelegationRecord[];
  oauth_count: number;
  teams: TeamRecord[];
  team_count: number;
  license: LicenseAllocationRecord | null;
  verification: VerificationResult;
  pending_actions: string[];
}
