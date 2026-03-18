import type { CredentialLeakAssessmentParams } from "./schema.js";

export type { CredentialLeakAssessmentParams };

// ─── API response item types ─────────────────────────────────────

export interface DetectionItem {
  id: string;
  username_expression: string;
  password_expression: string;
  score: number;
}

export interface DetectionsResponse {
  result: DetectionItem[] | null;
  result_info?: {
    count: number;
    page: number;
    per_page: number;
    total_count: number;
  };
}

export interface TokenValidationConfigItem {
  id: string;
  hostname: string;
  path: string;
  action: string;
  enabled: boolean;
}

export interface TokenValidationConfigResponse {
  result: TokenValidationConfigItem[] | null;
}

export interface RateLimitMatch {
  request: {
    url: { value: string };
    methods: string[];
    schemes: string[];
  };
  response: {
    status: number[];
    headers: unknown[];
  };
}

export interface RateLimitItem {
  id: string;
  description: string;
  match: RateLimitMatch;
  threshold: number;
  period: number;
  action: {
    mode: string;
    timeout?: number;
    response?: { content_type: string; body: string };
  };
  enabled: boolean;
}

export interface RateLimitsResponse {
  result: RateLimitItem[] | null;
  result_info?: {
    page: number;
    per_page: number;
    total_count: number;
    count: number;
  };
}

// ─── Computed assessment ─────────────────────────────────────────

export interface AssessmentResult {
  detectionCount: number;
  tokenValidationEnabled: boolean;
  rateLimitPresent: boolean;
  rateLimitAdequate: boolean;
  verdict: "NO_DETECTIONS" | "POSSIBLE_FALSE_POSITIVE" | "LIKELY_BREACH" | "INCONCLUSIVE";
  recommendations: string[];
}

