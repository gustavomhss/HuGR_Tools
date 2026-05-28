import type { ProjectEndpointRoutingParams } from "./schema.js";

export type { ProjectEndpointRoutingParams };

export interface ProjectInfo {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
}

export interface VerificationEntry {
  type: string;
  status: string;
  verification_records: Array<{ type: string; name: string; value: string }>;
}

export interface CustomHostnameResponse {
  custom_hostname: string | null;
  status: string;
  ssl: { status: string };
  data: VerificationEntry[];
}

export interface VanitySubdomainResponse {
  custom_domain: string | null;
  status: string;
}

export interface CustomHostnameInfo {
  hostname: string | null;
  status: string;
  ssl_status: string;
  verification_records: VerificationEntry[];
}

export interface VanitySubdomainInfo {
  subdomain: string | null;
  status: string;
}

export interface RoutingResolution {
  routing_type: "CUSTOM_HOSTNAME" | "VANITY_SUBDOMAIN" | "DEFAULT";
  active_endpoint: string;
}
