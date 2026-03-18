import type { Web3GatewayReadinessParams } from "./schema.js";

export type { Web3GatewayReadinessParams };

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  plan: string;
  name_servers: string[];
}

export interface HostnameStatus {
  found: boolean;
  id: string | null;
  name: string;
  status: string;
  dnslink: string | null;
  error: string | null;
  created_on: string | null;
}

export interface ContentListConfig {
  configured: boolean;
  action: string | null;
}
