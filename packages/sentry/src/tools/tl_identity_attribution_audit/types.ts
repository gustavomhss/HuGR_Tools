import type { IdentityAttributionAuditParams } from "./schema.js";

export type { IdentityAttributionAuditParams };

export interface MemberRecord {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
  teamRoles: unknown[];
}

export interface IntegrationProvider {
  slug: string;
  name: string;
}

export interface IntegrationRecord {
  id: string;
  name: string;
  provider: IntegrationProvider;
  status: string;
  dateCreated: string;
  domain?: string;
  accountType?: string;
  authStatus?: string;
}

export interface CoverageDelta {
  totalMembers: number;
  activeMembers: number;
  pendingMembers: number;
  totalIntegrations: number;
  healthyIntegrations: number;
  brokenIntegrations: number;
}

export interface OffboardingCandidate {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
}

export interface ReauthCandidate {
  id: string;
  name: string;
  providerSlug: string;
  status: string;
  dateCreated: string;
}

export interface RepairTargets {
  offboardingCandidates: OffboardingCandidate[];
  reauthCandidates: ReauthCandidate[];
}
