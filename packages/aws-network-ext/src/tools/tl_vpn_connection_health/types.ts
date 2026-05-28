// Internal types for VPN connection health handler

export interface VpnConnectionHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
