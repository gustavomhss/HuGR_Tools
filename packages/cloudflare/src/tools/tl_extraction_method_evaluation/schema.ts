import { z } from "zod";

export const ExtractionMethodEvaluationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID that owns the Browser Rendering subscription and will be billed for extraction requests"
  ),
  sample_url: z.string().max(2048).describe(
    "Full URL of the target product or content page to test all extraction methods against (must be publicly accessible)"
  ),
  estimated_monthly_requests: z.number().describe(
    "Expected number of Browser Rendering API requests per month for the new content source, used to verify account capacity headroom"
  ),
  cache_ttl: z.number().optional().default(0).describe(
    "Cache TTL in seconds for extraction requests. Set to 0 to disable caching and force a fresh page load for each method"
  ),
  wait_for_selector: z.string().max(1024).optional().describe(
    "CSS selector to wait for before extracting content, useful for pages with dynamic or lazy-loaded content"
  ),
  json_prompt: z.string().max(1024).optional().describe(
    "Natural language prompt describing what structured data to extract for the JSON method (e.g. 'Extract product title, price, description, and features')"
  ),
}).strict();

export type ExtractionMethodEvaluationParams = z.infer<typeof ExtractionMethodEvaluationInput>;
