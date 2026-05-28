import type { ProjectDsnAuditParams } from "./schema.js";

export type { ProjectDsnAuditParams };

export interface OrgDetail {
  id: string;
  slug: string;
  name: string;
  status: { id: string; name: string };
  dateCreated: string;
  features: string[];
}

export interface ProjectSummary {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
  dateCreated: string;
  organization: { id: string; slug: string };
}

export interface ProjectDetail {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
  dateCreated: string;
  teams: Array<{ id: string; slug: string; name: string }>;
}

export interface ClientKey {
  id: string;
  label: string;
  isActive: boolean;
  dateCreated: string;
  dsn: { public: string; secret: string; csp: string };
}

export interface AnnotatedKey extends ClientKey {
  isCompromised: boolean;
  compromiseStatus: string;
}

export interface AuditRecord {
  timestamp: string;
  organizationSlug: string;
  organizationName: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  platform: string;
  ownerTeams: string[];
  compromisedDsn: string;
  compromisedKeyLabel: string;
  compromisedKeyCount: number;
  totalKeys: number;
  incidentContext: string;
}
