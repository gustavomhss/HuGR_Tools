import type { MemberAccessLifecycleParams } from "./schema.js";

export type { MemberAccessLifecycleParams };

export interface TeamMember {
  uid: string;
  email: string;
  username: string;
  role: string;
  joinedFrom?: { origin: string };
  createdAt?: number;
}

export interface AccessGroup {
  id: string;
  name: string;
  teamId: string;
  projectCount: number;
  createdAt: string;
}

export interface GroupMember {
  uid: string;
  email?: string;
  username?: string;
  role: string;
}

export interface GroupMembershipEntry {
  groupId: string;
  groupName: string;
  isMember: boolean | null;
  memberRole: string | null;
  fetchError: boolean;
}

export interface ActionItem {
  action: string;
  groupName?: string;
  status?: string;
}

export interface VerificationResult {
  overall_verdict: "PASS" | "FAIL" | "PARTIAL";
  action_items: ActionItem[];
  groupsWithMember: GroupMembershipEntry[];
  groupsMissingMember: GroupMembershipEntry[];
}
