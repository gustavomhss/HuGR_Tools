import type { SsoLockoutDiagnosisParams } from "./schema.js";

export type { SsoLockoutDiagnosisParams };

export interface TeamMember {
  uid: string;
  email: string;
  role: string;
  confirmed: boolean;
  joinedAt?: number;
  createdAt?: number;
}

export interface TeamInvitation {
  uid: string;
  email: string;
  role: string;
  createdAt: number;
}

export interface SamlConnection {
  type: string;
  status: string;
  issuer: string;
}

export interface TeamSamlConfig {
  enforced: boolean;
  connection: SamlConnection | null;
}

export interface TeamResponse {
  id: string;
  slug: string;
  name: string;
  plan: string;
  saml?: TeamSamlConfig;
  updatedAt: number;
}

export interface MembersResponse {
  members: TeamMember[];
  pagination: { count: number; next: string | null };
}

export interface InvitesResponse {
  invitations: TeamInvitation[];
}

export type MembershipStatus = "MEMBER" | "INVITED" | "NOT_MEMBER";

export type RootCause =
  | "MEMBERSHIP_GAP"
  | "SAML_MISCONFIGURATION"
  | "IDP_ESCALATION_REQUIRED"
  | "SSO_NOT_ENFORCED";

export interface LockoutVerdict {
  membershipStatus: MembershipStatus;
  samlEnforced: boolean;
  rootCause: RootCause;
  member: TeamMember | null;
  invite: TeamInvitation | null;
}
