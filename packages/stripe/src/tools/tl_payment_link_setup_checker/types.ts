import type { PaymentLinkSetupCheckerParams } from "./schema.js";

export type { PaymentLinkSetupCheckerParams };

export interface ShippingRateItem {
  id: string;
  display_name: string;
  active: boolean;
  type: string;
  fixed_amount: { amount: number; currency: string } | null;
  tax_behavior: string;
}

export interface PaymentLinkItem {
  id: string;
  active: boolean;
  url: string;
  metadata: Record<string, unknown>;
}

export interface TargetPaymentLink {
  id: string;
  active: boolean;
  url: string;
  shipping_options: Array<{ shipping_rate: string }> | null;
  shipping_address_collection: unknown;
  metadata: Record<string, unknown> | null;
  payment_method_types: string[] | null;
  after_completion: { type: string } | null;
}

export interface ShippingRateExtracted {
  id: string;
  display_name: string;
  active: boolean;
  amount: number;
  currency: string;
  tax_behavior: string;
}

export interface TargetLinkExtracted {
  id: string;
  active: boolean;
  url: string;
  shippingOptionIds: string[];
  metadata: Record<string, unknown>;
  payment_method_types: string[];
  after_completion_type: string;
}

export interface ShippingRateValidationRow {
  id: string;
  display_name: string;
  amount: number;
  currency: string;
  isActive: boolean;
  foundInCatalog: boolean;
}

export interface DuplicateCandidateRow {
  id: string;
  url: string;
  active: boolean;
}

export interface ReadinessSummary {
  shipping_rates_ok: boolean;
  duplicate_count: number;
  link_active: boolean;
  overall_ready: boolean;
  shipping_rates_total: number;
  catalog_rates_available: number;
}
