import type { ArtifactStorageAuditParams } from "./schema.js";

export type { ArtifactStorageAuditParams };

export interface ArtifactStatusResponse {
  status: string;
  remoteCacheEnabled: boolean;
}

export interface TeamResponse {
  id: string;
  name: string;
  slug: string;
  plan: string;
  memberCount: number;
  createdAt: number;
}

export interface ArtifactResponse {
  hash: string;
  size: number;
  duration: number;
  tag: string | null;
}

export interface ArtifactSample {
  hash: string;
  size: number;
  duration: number;
  tag: string | null;
  sizeMB: string;
}

export interface CacheStatus {
  status: string;
  remoteCacheEnabled: boolean;
}

export interface TeamContext {
  id: string;
  name: string;
  slug: string;
  plan: string;
  memberCount: number;
}

export interface StorageStats {
  totalSampledSizeBytes: number;
  avgSizeBytes: number;
  largeArtifactCount: number;
  tagBreakdown: Record<string, number>;
  totalSampledSizeMB: string;
}
