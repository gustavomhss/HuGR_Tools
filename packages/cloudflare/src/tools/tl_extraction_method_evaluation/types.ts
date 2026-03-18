import type { ExtractionMethodEvaluationParams } from "./schema.js";

export type { ExtractionMethodEvaluationParams };

export interface BrowserRenderingTextResponse {
  success: boolean;
  result: string;
  meta: { status: number; title: string };
  errors: Array<{ code: number; message: string }>;
}

export interface BrowserRenderingJsonResponse {
  success: boolean;
  result: Record<string, unknown> | null;
  meta: { status: number; title: string };
  errors: Array<{ code: number; message: string }>;
}

export interface UsageEntry {
  product: string;
  used: number;
  limit: number;
  unit: string;
}

export interface UsageResponse {
  success: boolean;
  result: UsageEntry[];
  errors: Array<{ code: number; message: string }>;
}

export interface MethodComparisonRow {
  method: string;
  endpoint: string;
  output_preview: string;
  size_chars: number;
  quality_score: string;
  status: string;
  heading_count?: number;
  field_count?: number;
}

export interface CapacityAssessment {
  status: "SUFFICIENT" | "INSUFFICIENT" | "UNKNOWN";
  reason?: string;
  current_usage: number | null;
  usage_limit: number | null;
  available_headroom: number | null;
  estimated_monthly_requests?: number;
  headroom_after_addition: number | null;
  has_capacity: boolean | null;
}

export interface Recommendation {
  recommended_method: string;
  quality_score: string;
  rationale: string;
  pipeline_config: {
    extraction_method: string;
    endpoint: string;
    cacheTTL: number;
    waitForSelector?: string;
  };
  capacity_warning: boolean;
}
