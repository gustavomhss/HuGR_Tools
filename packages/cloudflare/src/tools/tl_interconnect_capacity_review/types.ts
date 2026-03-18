import type { InterconnectCapacityReviewParams } from "./schema.js";

export type { InterconnectCapacityReviewParams };

// ─── API response item shapes ────────────────────────────────────

export interface InterconnectItem {
  id: string;
  name: string;
  description: string;
  facility: string;
  status: string;
  port_type: string;
  bandwidth: number;
  cni_ids: string[];
  created: string;
  modified: string;
}

export interface SlotItem {
  id: string;
  name: string;
  facility: string;
  port_type: string;
  available: boolean;
  capacity: number;
  description: string;
}

export interface BgpConfig {
  customer_asn: number;
  cloudflare_asn: number;
  md5_key: string;
}

export interface CniItem {
  id: string;
  name: string;
  description: string;
  interconnect_id: string;
  status: string;
  interface_address: string;
  bgp: BgpConfig;
}

export interface ServiceItem {
  id: string;
  name: string;
  description: string;
  type: string;
  endpoint: string;
  status: string;
}

export interface CniSettings {
  bgp_md5_enabled: boolean;
  default_bgp_timer: number;
  auto_assign_naming: boolean;
  naming_prefix: string;
  ha_mode: string;
  default_port_type: string;
}

// ─── API response wrappers ───────────────────────────────────────

export interface InterconnectsListResponse {
  result: InterconnectItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface InterconnectGetResponse {
  result: InterconnectItem;
  success: boolean;
}

export interface SlotsListResponse {
  result: SlotItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface CnisListResponse {
  result: CniItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface ServicesListResponse {
  result: ServiceItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface SettingsGetResponse {
  result: CniSettings;
  success: boolean;
}

// ─── Enriched / derived types ────────────────────────────────────

export interface EnrichedCniItem extends CniItem {
  interconnect_name: string;
}
