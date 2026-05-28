import type { ExtensionHealthDiagnosisParams } from "./schema.js";

export type { ExtensionHealthDiagnosisParams };

export interface ExtensionItem {
  id: string;
  name: string;
  enabled: boolean;
  endpoint_url: string;
  extension_schema: { id: string; type: string };
  extension_objects: Array<{ id: string; type: string; name: string }>;
}

export interface ExtensionDetail {
  id: string;
  name: string;
  enabled: boolean;
  endpoint_url: string;
  config: Record<string, unknown>;
  extension_schema: { id: string; type: string; summary: string };
  extension_objects: Array<{ id: string; type: string; name: string }>;
  created_at: string;
  updated_at: string;
}

export interface VendorDetail {
  id: string;
  name: string;
  type: string;
  website: string;
  logo_url: string;
  description: string;
}

export interface EnrichedExtension {
  id: string;
  name: string;
  enabled: boolean;
  endpoint_url: string | null;
  config: Record<string, unknown>;
  extension_schema_id: string;
  services: Array<{ id: string; name: string }>;
  created_at: string;
  updated_at: string;
  vendor_name: string;
  vendor_website: string | null;
  vendor_available: boolean;
}

export interface Diagnosis {
  root_cause: string;
  severity: string;
  remediation: string | null;
  extension_id: string;
  extension_name: string;
}
