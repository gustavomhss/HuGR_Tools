import type { ServiceTopologySnapshotParams } from "./schema.js";

export type { ServiceTopologySnapshotParams };

// ─── Raw API response shapes ──────────────────────────────────────

export interface RawBusinessService {
  id: string;
  name: string;
  description?: string;
  point_of_contact?: string;
  team?: { id: string; name: string };
}

export interface RawTechnicalService {
  id: string;
  name: string;
  status?: string;
  description?: string;
  teams?: Array<{ id: string; name: string }>;
}

export interface RawDependencyRelationship {
  id: string;
  type: string;
  supporting_service: { id: string; type: string };
  dependent_service: { id: string; type: string };
}

// ─── Mapped intermediate types (post-transform) ───────────────────

export interface MappedBS {
  id: string;
  name: string;
  description: string;
  point_of_contact: string;
  team_id: string | null;
  team_name: string | null;
}

export interface MappedTS {
  id: string;
  name: string;
  status: string;
  description: string;
  team_ids: string[];
}

export interface MappedDep {
  dependency_id: string;
  supporting_service_id: string;
  supporting_service_type: string;
  dependent_service_id: string;
  dependent_service_type: string;
}

export interface SupportingServiceEntry {
  ts_id: string;
  ts_name: string;
  ts_status: string;
}

export interface DepMapEntry {
  bs_id: string;
  bs_name: string;
  bs_description: string;
  bs_poc: string;
  bs_team_name: string;
  supporting_services: SupportingServiceEntry[];
  supporting_count: number;
}
