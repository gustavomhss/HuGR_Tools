import type { ExtensionSetupTemplateParams } from "./schema.js";

export type { ExtensionSetupTemplateParams };

export interface VendorItem {
  id: string;
  name: string;
  description: string;
  website: string;
  type: string;
}

export interface ServiceItem {
  id: string;
  name: string;
  status: string;
  description: string;
  escalation_policy: { id: string; name: string };
}

export interface ExtensionItem {
  id: string;
  name: string;
  type: string;
  endpoint_url: string;
  extension_schema: { id: string; type: string; summary: string };
  extension_objects: Array<{ id: string; name: string; type: string }>;
  config: Record<string, unknown>;
}

export interface ExtensionDetail {
  id: string;
  name: string;
  type: string;
  endpoint_url: string;
  config: Record<string, unknown>;
  extension_schema: { id: string; summary: string; type: string };
  extension_objects: Array<{ id: string; name: string; type: string }>;
}

export interface VendorsResponse {
  vendors: VendorItem[];
  more: boolean;
  total: number;
}

export interface ServicesResponse {
  services: ServiceItem[];
  more: boolean;
  total: number;
}

export interface ExtensionsResponse {
  extensions: ExtensionItem[];
  more: boolean;
  total: number;
}

export interface ExtensionResponse {
  extension: ExtensionDetail;
}

export interface TemplateExtension {
  extension_schema_id: string;
  extension_schema_summary: string;
  endpoint_url_template: string;
  config_template: Record<string, unknown>;
  target_extension_objects: Array<{ id: string; type: string; name: string }>;
}

export interface CreationPackage {
  vendor_schemas: Array<{ id: string; name: string; description: string }>;
  reference_service: { id: string; name: string; status: string };
  target_service: { id: string; name: string; status: string };
  reference_extensions_count: number;
  template_extension: TemplateExtension | null;
}
