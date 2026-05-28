import type { ShippingRateDependencyAuditParams } from "./schema.js";

export type { ShippingRateDependencyAuditParams };

export interface ShippingRate {
  id: string;
  display_name: string;
  active: boolean;
  type: string;
  fixed_amount: { amount: number; currency: string } | null;
  tax_behavior: string;
  tax_code?: string | null;
  created: number;
}

export interface ShippingRateListResponse {
  data: ShippingRate[];
  has_more: boolean;
}

export type ShippingRateRef =
  | string
  | {
      id: string;
      display_name: string;
      active: boolean;
      type: string;
      fixed_amount: { amount: number; currency: string } | null;
      tax_behavior: string;
    };

export interface ShippingOption {
  shipping_amount: number;
  shipping_rate: ShippingRateRef;
}

export interface PaymentLinkBase {
  id: string;
  object: string;
  active: boolean;
  url: string;
  shipping_options: ShippingOption[];
}

export interface PaymentLinkListResponse {
  data: PaymentLinkBase[];
  has_more: boolean;
}

export interface EnrichedLink extends PaymentLinkBase {
  enrichmentFailed?: boolean;
}

export interface DependencyEntry {
  rate: ShippingRate;
  linkedLinks: Array<{ id: string; url: string; active: boolean }>;
}

export interface OrphanedRef {
  linkId: string;
  url: string;
  linkActive: boolean;
  orphanedRateId: string;
}
