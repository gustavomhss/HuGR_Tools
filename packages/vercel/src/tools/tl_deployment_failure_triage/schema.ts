import { z } from "zod";

export const DeploymentFailureTriageInput = z
  .object({
    project_id_or_name: z.string().min(1).max(256).describe("Vercel project id or name."),
    team_id: z.string().max(256).optional().describe("Vercel team id (overrides the client default)."),
    deployment_id: z.string().max(256).optional().describe("Failing deployment to focus on (dpl_… or URL). Default: most recent ERROR deployment."),
    lookback_hours: z.number().positive().max(168).default(24).describe("Deploy history + error window. Default 24."),
    window_end: z.number().int().positive().optional().describe("End of window, epoch SECONDS. Default now."),
    bucket_minutes: z.number().int().min(1).max(60).default(5).describe("Bucket size for onset/join. Default 5."),
    regression_window_minutes: z.number().positive().max(720).default(30).describe("Errors starting within this long after a production deploy are attributed to it. Default 30."),
    compare_minutes: z.number().positive().max(720).default(60).describe("Before/after window around each deploy for the error-rate ratio. Default 60."),
    cf_zone_tag: z.string().min(8).max(64).optional().describe("Cloudflare zone of the production domain. Omit => edge join skipped (degraded)."),
    cf_hosts: z.array(z.string().max(256)).max(20).optional().describe("Production hostnames at the edge."),
    cf_paths: z.array(z.string().max(256)).max(20).optional().describe("Restrict edge analytics to path prefixes."),
    edge_min_error_rate: z.number().min(0).max(1).default(0.02).describe("Min 5xx rate for an anomalous edge bucket. Default 0.02."),
    edge_min_errors: z.number().int().min(1).default(5).describe("Min 5xx count for an anomalous edge bucket. Default 5."),
    dd_metric_query: z.string().max(1000).optional().describe("Datadog app error metric, e.g. sum:trace.http.request.errors{service:web}.as_count()"),
    // Deprecated v1 parameter (still accepted).
    limit: z.number().optional().describe("DEPRECATED (v1): ignored — the tool inspects the full deployment window (lookback_hours)."),
    dd_log_query: z.string().max(1000).optional().describe("Datadog log query when no metric, e.g. service:web status:error"),
  })
  .strict();

export type DeploymentFailureTriageParams = z.infer<typeof DeploymentFailureTriageInput>;
