import type { WaitingRoomReadinessParams } from "./schema.js";

export type { WaitingRoomReadinessParams };

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  plan_name: string;
}

export interface WaitingRoomListItem {
  id: string;
  name: string;
  host: string;
  path: string;
  total_active_users: number;
  new_users_per_minute: number;
  enabled: boolean;
  mode: string;
  created_on: string;
  modified_on: string;
}

export interface WaitingRoomDetail extends WaitingRoomListItem {
  session_duration: number;
  json_response_enabled: boolean;
  queue_all: boolean;
  disable_session_renewal: boolean;
}

export interface WaitingRoomEvent {
  id: string;
  name: string;
  event_start_time: string;
  event_end_time: string;
  prequeue_start_time: string | null;
  shuffle_at_event_start: boolean;
  total_active_users: number;
  new_users_per_minute: number;
  disable_session_renewal: boolean;
  created_on: string;
  modified_on: string;
}

export interface EventWithConflict extends WaitingRoomEvent {
  scheduling_conflict: boolean;
}

export interface HostnameAlignment {
  zone_name: string;
  checked_hostname: string;
  aligned: boolean;
  status: string;
}
