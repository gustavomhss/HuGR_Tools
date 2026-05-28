import type { StorageComplianceSnapshotParams } from "./schema.js";

export type { StorageComplianceSnapshotParams };

// c1 response shape — GET /v1/projects/{ref}/config/storage
// API returns camelCase keys (e.g., fileSizeLimit, imageTransformation)
export interface StorageConfigResponse {
  fileSizeLimit: number | null;
  features: {
    imageTransformation: {
      enabled: boolean;
    };
    s3Protocol: {
      enabled: boolean;
    };
  };
  // Legacy snake_case aliases (not returned by API, kept for compat)
  file_size_limit?: number | null;
  allowed_mime_types?: string[] | null;
  s3_enabled?: boolean;
}

// c2 response shape — GET /v1/projects/{ref}/storage/buckets (array element)
export interface BucketResponse {
  id: string;
  name: string;
  public: boolean;
  file_size_limit: number | null;
  allowed_mime_types: string[] | null;
  created_at: string;
  updated_at: string;
}

// Intermediate type produced by processBuckets (t2 output)
export interface ProcessedBucket {
  name: string;
  visibility: string;
  sizeLimit: string;
  mimeRestrictions: string;
  createdAt: string;
}

// Aggregate metrics produced by computeSummary (t3 output)
export interface StorageSummary {
  totalBuckets: number;
  publicBucketCount: number;
  privateBucketCount: number;
}
