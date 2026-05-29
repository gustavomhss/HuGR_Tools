import { z } from "zod";

export const CrawlFailureDiagnosisInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID that owns the crawl jobs being investigated"
  ),
  failed_job_id: z.string().describe(
    "Job ID of a failed crawl run to retrieve error details and configuration from"
  ),
  successful_job_id: z.string().describe(
    "Job ID of a recent successful crawl run used as the baseline for configuration comparison"
  ),
  baseline_failure_rate: z.string().optional().describe(
    "Baseline failure rate percentage from external monitoring for comparison context (e.g. '2%')"
  ),
}).strict();

export type CrawlFailureDiagnosisParams = z.infer<typeof CrawlFailureDiagnosisInput>;
