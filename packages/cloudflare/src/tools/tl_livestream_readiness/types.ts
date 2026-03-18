import type { LivestreamReadinessParams } from "./schema.js";

export type { LivestreamReadinessParams };

export interface AppItem {
  app_id: string;
  app_name: string;
  turn_enabled: boolean;
  max_concurrent_users: number;
  created_at: string;
}

export interface VideoConfig {
  resolution: string;
  width: number;
  height: number;
  frame_rate: number;
  bitrate: number;
}

export interface PresetItem {
  id: string;
  name: string;
  video_config: VideoConfig | null;
  audio_config: { quality: string };
  created_at: string;
}

export interface ScoredPreset extends PresetItem {
  best_match: boolean;
}

export interface WebhookItem {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  created_at: string;
}

export interface LivestreamItem {
  id: string;
  name: string;
  status: string;
  input?: { rtmp?: { url: string; stream_key: string } };
  output?: Array<{ url: string }>;
  preset_id: string;
  created: string;
  preview_url?: string;
}

export interface WebhookCoverage {
  webhooks: WebhookItem[];
  coveredEvents: string[];
  missingEvents: string[];
}
