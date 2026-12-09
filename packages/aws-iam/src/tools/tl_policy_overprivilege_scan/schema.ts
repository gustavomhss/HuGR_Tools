import { z } from "zod";

export const CostModelInput = z.object({
  per_resource_usd: z.record(z.string(), z.number().min(0).max(1e9)).optional().describe("Exposure value per resource by service prefix, e.g. {\"s3\": 5000, \"rds\": 20000}. Overrides defaults."),
  default_per_resource_usd: z.number().min(0).max(1e9).optional().default(1_000).describe("Exposure value per resource for services without an explicit value (default 1000)"),
  default_resources_per_service: z.number().int().min(0).max(1e6).optional().default(10).describe("Assumed resource count when resource_inventory has no entry (default 10)"),
  read_only_factor: z.number().min(0).max(1).optional().default(0.3).describe("Fraction of exposure value counted for read-only access (default 0.3)"),
  compromise_probability_per_principal: z.number().min(0).max(1).optional().default(0.02).describe("Annual probability a single principal's credentials are abused (default 0.02)"),
});

export const PolicyOverprivilegeScanInput = z.object({
  scope: z.enum(["Local", "All"]).optional().default("Local").describe("Managed policy scope (default Local = customer managed)"),
  only_attached: z.boolean().optional().default(true).describe("Only policies attached to at least one principal (default true)"),
  limit: z.number().int().min(1).max(1_000).optional().default(200).describe("Max managed policies scanned (default 200)"),
  include_inline: z.boolean().optional().default(true).describe("Scan inline policies of users and roles"),
  max_principals_inline: z.number().int().min(0).max(1_000).optional().default(200).describe("Max users+roles whose inline policies are scanned (default 200)"),
  include_access_advisor: z.boolean().optional().default(true).describe("Join IAM Access Advisor (last-accessed) for flagged policies"),
  access_advisor_max_targets: z.number().int().min(0).max(50).optional().default(10).describe("Max flagged policies/principals sent to Access Advisor (default 10)"),
  access_advisor_poll_attempts: z.number().int().min(1).max(30).optional().default(10),
  unused_days: z.number().int().min(1).max(400).optional().default(90).describe("A granted service not used for this many days counts as unused (default 90)"),
  resource_inventory: z.record(z.string(), z.number().int().min(0).max(1e7)).optional().describe("Resource counts by service prefix, e.g. {\"s3\": 120, \"rds\": 8}. Missing services use cost_model.default_resources_per_service (flagged as assumption)."),
  cost_model: CostModelInput.optional().prefault({}),
});

export type PolicyOverprivilegeScanParams = z.input<typeof PolicyOverprivilegeScanInput>;
export type PolicyOverprivilegeScanResolved = z.output<typeof PolicyOverprivilegeScanInput>;
export type CostModelResolved = z.output<typeof CostModelInput>;
