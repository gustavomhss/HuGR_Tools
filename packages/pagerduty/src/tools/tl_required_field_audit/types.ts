import type { RequiredFieldAuditParams } from "./schema.js";

export type { RequiredFieldAuditParams };

export interface CustomField {
  id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  required: boolean;
  default_value: string | null;
}

export interface CustomFieldsResponse {
  custom_fields: CustomField[];
}

export interface ServiceData {
  id: string;
  name: string;
  status: string;
  teams: Array<{ id: string }>;
}

export interface ServicesResponse {
  services: ServiceData[];
  more: boolean;
  total: number;
}

export interface Team {
  id: string;
  name: string;
}

export interface TeamsResponse {
  teams: Team[];
  more: boolean;
  total: number;
}

export interface ServiceFieldValue {
  id: string;
  display_name: string;
  value: string | null;
}

export interface ServiceFieldValuesResponse {
  custom_fields: ServiceFieldValue[];
}

export interface ExtractedService {
  id: string;
  name: string;
  team_id: string | null;
}

export interface Violation {
  service_id: string;
  service_name: string;
  team_id: string | null;
  field_id: string;
  field_display_name: string;
}

export interface EnrichedViolation {
  service_id: string;
  service_name: string;
  team_id: string | null;
  team_name: string;
  field_id: string;
  field_display_name: string;
}

export interface ViolationGroup {
  team_name: string;
  violations: Array<{
    service_id: string;
    service_name: string;
    field_display_name: string;
  }>;
}
