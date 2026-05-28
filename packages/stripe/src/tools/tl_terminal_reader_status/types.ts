import type { TerminalReaderStatusParams } from "./schema.js";

export type { TerminalReaderStatusParams };

export interface TerminalReaderResponse {
  id: string;
  object: string;
  status: string;
  label: string;
  device_type: string;
  serial_number: string;
  location: string | null;
  last_seen_at: number | null;
  ip_address: string | null;
  action: Record<string, unknown> | null;
  livemode: boolean;
  metadata: Record<string, unknown>;
}

export interface TerminalReadersListResponse {
  object: string;
  data: Array<{
    id: string;
    object: string;
    status: string;
    label: string;
    device_type: string;
    serial_number: string;
    location: string | null;
    last_seen_at: number | null;
  }>;
  has_more: boolean;
  url: string;
}

export interface ReaderDetail {
  id: string;
  status: string;
  label: string;
  device_type: string;
  serial_number: string;
  location: string | null;
  last_seen_at: number | null;
  ip_address: string | null;
  action: Record<string, unknown> | null;
  offline_duration_minutes: number | null;
}

export interface LocationReader {
  id: string;
  status: string;
  label: string;
  device_type: string;
  serial_number: string;
  last_seen_at: number | null;
}

export interface EnrichedStatus {
  readerDetail: ReaderDetail;
  locationReaders: LocationReader[];
  onlineCount: number;
  offlineCount: number;
  totalCount: number;
  backupAvailable: boolean;
  recommendation: string;
  offlineDurationMinutes: number | null;
}
