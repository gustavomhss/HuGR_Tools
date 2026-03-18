import type { AccountSecurityInvestigationParams } from "./schema.js";

export type { AccountSecurityInvestigationParams };

export interface TokenRow {
  name: string;
  id: string;
  status: string;
  policyScopes: string;
  lastUsedOn: string;
  expiresOn: string;
}

export interface AuditEventRow {
  when: string;
  actorEmail: string;
  actorId: string;
  actorIp: string;
  actorType: string;
  actionType: string;
  actionResult: string;
  resourceType: string;
  resourceId: string;
  memberRole: string;
}

export interface MemberRow {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: string;
  roleNames: string;
}

export interface SuspectActor {
  id: string;
  email: string;
  fullName: string;
  status: string;
  twoFaEnabled: boolean;
  roles: string[];
  eventCount: number;
}

export interface AssessmentFlags {
  highRiskTokens: TokenRow[];
  uniqueActorCount: number;
  failedActionCount: number;
  suspiciousPatterns: string[];
}
