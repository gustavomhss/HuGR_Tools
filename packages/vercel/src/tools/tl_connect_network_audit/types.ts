import type { ConnectNetworkAuditParams } from "./schema.js";

export type { ConnectNetworkAuditParams };

export interface NetworkListItem {
  networkId: string;
  name: string;
  status: string;
  teamId: string;
  createdAt: string;
}

export interface NetworkDetail {
  networkId: string;
  name: string;
  status: string;
  teamId: string;
  createdAt: string;
  description?: string | null;
  cidr?: string | null;
  region?: string | null;
}

export interface NetworkProject {
  id: string;
  name: string;
}

export interface EnrichedNetwork {
  networkId: string;
  name: string;
  status: string;
  teamId: string;
  createdAt: string;
  description: string | null;
  cidr: string | null;
  region: string | null;
  projects: NetworkProject[];
}

export type ComplianceCategory = "COMPLIANT" | "UNDOCUMENTED" | "ORPHANED" | "STALE";

export interface ClassifiedNetwork extends EnrichedNetwork {
  ageInDays: number;
  projectCount: number;
  compliance_category: ComplianceCategory;
}

export interface ComplianceSummary {
  total: number;
  compliant: number;
  undocumented: number;
  orphaned: number;
  stale: number;
}
