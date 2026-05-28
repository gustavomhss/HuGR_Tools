import type { MemberAccessProfileParams } from "./schema.js";

export type { MemberAccessProfileParams };

export interface OrganizationResponse {
  id: string;
  slug: string;
  name: string;
  status: { id: string; name: string };
  dateCreated: string;
  features: string[];
}

export interface MemberListItem {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
  teamRoles: Array<{ teamSlug: string; role: string }>;
}

export interface MemberDetailResponse {
  id: string;
  email: string;
  role: string;
  roleName?: string;
  pending: boolean;
  expired?: boolean;
  dateCreated: string;
  teamRoles: Array<{ teamSlug: string; role: string | null }>;
  user?: {
    id: string;
    name: string;
    username: string;
    dateJoined: string;
    lastLogin: string;
  } | null;
}

export interface TeamListItem {
  id: string;
  slug: string;
  name: string;
  isMember: boolean;
  dateCreated: string;
  memberCount: number;
}

export interface MemberDetail {
  id: string;
  email: string;
  role: string;
  roleName: string;
  pending: boolean;
  expired: boolean;
  dateCreated: string;
  teamRoles: Array<{ teamSlug: string; role: string | null }>;
  userName: string | null;
  userUsername: string | null;
  lastLogin: string | null;
  dateJoined: string | null;
}

export interface EnrichedTeamMembership {
  teamSlug: string;
  teamName: string | null;
  teamRole: string;
  memberCount: number | null;
}

export interface RiskAssessment {
  scimRisk: boolean;
  teamCount: number;
  actionDecisionBrief: string;
  accessSummary: string;
}

// TABLE section columns: ["Team Name", "Slug", "Team Role", "Member Count"]
export interface TeamMembershipsRow {
  teamName: string;
  slug: string;
  teamRole: string;
  memberCount: string;
}
