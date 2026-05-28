import type { SchemaHealthCheckParams } from "./schema.js";

export type { SchemaHealthCheckParams };

export interface IncidentTypeItem {
  id: string;
  name: string;
  display_name: string;
  description: string;
  parent_type: string | null;
  created_at: string;
}

export interface TypeCustomField {
  id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  required: boolean;
  default_value: string | null;
}

export interface GlobalCustomField {
  id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  required: boolean;
  default_value: string | null;
  description: string;
}

export interface TemplateItem {
  id: string;
  name: string;
  description: string;
  template_type: string;
  created_at: string;
  updated_at: string;
}

export interface IncidentItem {
  id: string;
  title: string;
  status: string;
  incident_type: { id: string; name: string } | null;
  created_at: string;
}

export interface TypeWithFields extends IncidentTypeItem {
  type_fields: TypeCustomField[];
  type_field_count: number;
}

export interface TypeWithAdoption extends TypeWithFields {
  adoption_count: number | null;
  adoption_rate_pct: string | null;
}

export interface FieldAuditEntry {
  field_id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  required: boolean;
  default_value: string | null;
  description: string;
  assigned_to_types_count: number;
  is_orphan: boolean;
}

export interface TemplateAuditEntry {
  id: string;
  name: string;
  description: string;
  template_type: string;
  created_at: string;
  updated_at: string;
  duplicate_name_within_type: boolean;
}

export interface TemplateGroup {
  template_type: string;
  count: number;
  templates: TemplateAuditEntry[];
}

export interface AuditSummary {
  total_types: number;
  total_global_fields: number;
  total_templates: number;
  orphan_field_count: number;
  zero_adoption_type_count: number;
  duplicate_template_name_count: number;
  adoptionStatsAvailable: boolean;
}
