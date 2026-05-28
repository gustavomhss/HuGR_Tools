import type { CustomFieldSchemaCheckParams } from "./schema.js";

export type { CustomFieldSchemaCheckParams };

export interface ExistingField {
  id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  default_value: string | null;
  required: boolean;
}

export interface ConflictCandidate extends ExistingField {
  conflict_reason: string;
}

export interface ServiceInfo {
  id: string;
  name: string;
  status: string;
  team_id: string | null;
  team_name: string | null;
}

export interface ServiceFieldValue {
  field_id: string;
  display_name: string;
  data_type: string;
  value: string | null;
}

export interface FieldSchemaSummary {
  totalExistingFields: number;
  conflictCount: number;
  hasConflicts: boolean;
  proposedFieldName: string;
  proposedDataType: string;
  targetServiceId: string | null;
  targetServiceName: string | null;
  serviceFieldCount: number;
}
