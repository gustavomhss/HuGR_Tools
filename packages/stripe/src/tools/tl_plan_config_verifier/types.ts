import type { PlanConfigVerifierParams } from "./schema.js";

export type { PlanConfigVerifierParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ProductResponse {
  id: string;
  name: string;
  active: boolean;
  description: string;
  created: number;
  metadata: Record<string, string>;
}

export interface ProductFeatureItem {
  id: string;
  entitlement_feature: {
    id: string;
    name: string;
    lookup_key: string;
    active: boolean;
  };
}

export interface ProductFeaturesResponse {
  data: ProductFeatureItem[];
  has_more: boolean;
}

export interface PriceRecurring {
  interval: string;
  interval_count: number;
  usage_type: string;
}

export interface PriceResponse {
  id: string;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  type: string;
  product: string;
  recurring: PriceRecurring | null;
  billing_scheme: string;
  created: number;
}

export interface EntitlementFeatureItem {
  id: string;
  name: string;
  lookup_key: string;
  active: boolean;
  created: number;
}

export interface EntitlementFeaturesResponse {
  data: EntitlementFeatureItem[];
  has_more: boolean;
}

// ─── Transformation output types ─────────────────────────────────

export interface ProductStatus {
  id: string;
  name: string;
  active: boolean;
  status: string;
  description: string;
  created: number;
}

export interface ProductFeature {
  product_feature_id: string;
  feature_id: string;
  feature_name: string;
  lookup_key: string;
  feature_active: boolean;
}

export interface PriceDetails {
  id: string;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  display_amount: string;
  type: string;
  billing_interval: string;
  billing_scheme: string;
  product: string;
  product_match: boolean;
}

export interface EntitlementCatalogItem {
  lookup_key: string;
  catalog_id: string;
  catalog_name: string;
  catalog_active: boolean;
}

export interface ReadinessVerdict {
  status: "READY" | "MISCONFIGURED" | "INCOMPLETE";
  issues: string[];
  product_feature_count: number;
  price_product_match: boolean;
}
