import type { PcapTrafficInvestigationParams } from "./schema.js";

export type { PcapTrafficInvestigationParams };

export interface HealthCheck {
  enabled: boolean;
  type: string;
  rate: string;
  target: string;
}

export interface GRETunnel {
  id: string;
  name: string;
  description: string;
  cloudflare_gre_endpoint: string;
  customer_gre_endpoint: string;
  interface_address: string;
  mtu: number;
  ttl: number;
  health_check: HealthCheck;
  created_on: string;
  modified_on: string;
}

export interface SiteConnector {
  id: string;
  name: string;
}

export interface Site {
  id: string;
  name: string;
  description: string;
  location: { lat: string; lon: string };
  connector: SiteConnector;
  ha_mode: boolean;
  created_on: string;
  modified_on: string;
}

export interface ACL {
  id: string;
  name: string;
  description: string;
  forward_locally: boolean;
  protocols: string[];
  lan_1: { lan_id: string; port_ranges: string[] };
  lan_2: { lan_id: string; port_ranges: string[] };
}

export interface PcapFilterV1 {
  source_address?: string;
  destination_address?: string;
  protocol?: number;
}

export interface PcapEntry {
  id: string;
  status: string;
  type: string;
  system: string;
  submitted: string;
  filter_v1: PcapFilterV1;
  byte_limit: number;
  time_limit: number;
}

export type PcapDetail = PcapEntry;

