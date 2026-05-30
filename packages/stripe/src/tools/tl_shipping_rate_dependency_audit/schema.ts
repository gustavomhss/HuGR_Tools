import { z } from "zod";

export const ShippingRateDependencyAuditInput = z.object({
  shipping_rate_ids: z
    .array(z.string().max(100))
    .nullable()
    .default(null)
    .describe(
      "Specific ShippingRate IDs to scope the audit (e.g. ['shr_abc', 'shr_xyz']). If omitted, all active shipping rates are audited.",
    ),
  active_rates_only: z
    .boolean()
    .default(true)
    .describe(
      "When true, restricts the ShippingRate list query to active rates only. Set to false to include archived/inactive rates.",
    ),
  include_inactive_links: z
    .boolean()
    .default(false)
    .describe(
      "When true, inactive PaymentLinks are included in the dependency scan to surface orphaned rate references on deactivated links.",
    ),
}).strict();

export type ShippingRateDependencyAuditParams = z.infer<typeof ShippingRateDependencyAuditInput>;
