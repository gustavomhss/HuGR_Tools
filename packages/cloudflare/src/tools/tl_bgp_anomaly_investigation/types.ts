import type { BgpAnomalyInvestigationParams } from "./schema.js";

export type { BgpAnomalyInvestigationParams };

// ─── API response types ───────────────────────────────────────────

export interface RouteStats {
  total_routes: number;
  total_prefixes: number;
  total_ases: number;
  ipv4_prefixes: number;
  ipv6_prefixes: number;
}

export interface Pfx2AsEntry {
  prefix: string;
  origin_asn: number;
  peer_count: number;
}

export interface HijackEvent {
  id: number;
  timestamp: string;
  prefix: string;
  hijacker_asn: number;
  victim_asn: number;
  confidence_score: number;
  peer_seen_count: number;
  duration: number;
  is_stale: boolean;
}

export interface LeakEvent {
  id: number;
  timestamp: string;
  prefix: string;
  leaker_asn: number;
  origin_asn: number;
  upstream_asn: number;
  peer_count: number;
  confidence_score: number;
}

export interface AspaRecord {
  asn: number;
  providers: number[];
  afi_limit: string;
  status: string;
}

// ─── Transformation output types ─────────────────────────────────

export interface PrefixWithRpki extends Pfx2AsEntry {
  rpki_status: string;
  rpki_providers: number[];
  rpki_afi_limit: string | null;
}

export interface LegitimacyResult {
  legitimacy: "LEGITIMATE" | "SUSPICIOUS" | "UNDETERMINED";
  recommendation: string;
  hijackCount: number;
  leakCount: number;
  rpkiValid: boolean;
}

export interface OrgImpactEntry extends Pfx2AsEntry {
  is_impacted: boolean;
}
