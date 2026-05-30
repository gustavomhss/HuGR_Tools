import { z } from "zod";

export const RegulatoryAuditEvidencePackageInput = z.object({
  jurisdiction: z.string().max(1024).describe("Two-letter ISO 3166-1 alpha-2 country code for the jurisdiction under audit (e.g., DE, FR, GB, US)"),
  period_start: z.string().max(1024).describe("Start date of the audit period in ISO 8601 format (YYYY-MM-DD), used to bound the evidence window for rate history"),
  period_end: z.string().max(1024).describe("End date of the audit period in ISO 8601 format (YYYY-MM-DD), used to close the evidence window for rate history"),
  registration_status: z.string().max(1024).optional().default("active").describe("Filter tax registrations by lifecycle status: active, scheduled, or expired"),
  customer_limit: z.number().optional().default(100).describe("Maximum number of customers to retrieve for VAT ID exposure assessment (1–100)"),
  include_rate_history: z.boolean().optional().default(true).describe("Whether to include tax rate history and methodology sample sections in the evidence package"),
}).strict();

export type RegulatoryAuditEvidencePackageParams = z.infer<typeof RegulatoryAuditEvidencePackageInput>;
