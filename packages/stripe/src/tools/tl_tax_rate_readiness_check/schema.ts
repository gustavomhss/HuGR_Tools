import { z } from "zod";

export const TaxRateReadinessCheckInput = z.object({
  country: z
    .string().max(256)
    .describe(
      "ISO 3166-1 alpha-2 country code for the jurisdiction where the rate change will apply (e.g., 'DE' for Germany, 'FR' for France, 'US' for United States).",
    ),
  tax_rate_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe tax rate ID (e.g., 'txr_xxx') of the existing rate to use as the creation template. If omitted, the first active rate found for the target country is used as the template source.",
    ),
  effective_date: z
    .number()
    .optional()
    .describe(
      "Unix timestamp for the intended effective date of the new rate. Used to verify that active registrations cover this date window. Defaults to current timestamp if omitted.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of active tax rates to retrieve from the list endpoint (1–100). Increase if the account manages many rates across multiple jurisdictions.",
    ),
}).strict();

export type TaxRateReadinessCheckParams = z.infer<typeof TaxRateReadinessCheckInput>;
