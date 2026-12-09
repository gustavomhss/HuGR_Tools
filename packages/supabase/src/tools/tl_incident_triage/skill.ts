// Skill block for supabase_incident_triage.

import { crossSystemActions, shq, type NextAction, type Skill } from "@hugr-datadog/shared/incident/protocol";
import { TOOL, surfaceSlug, type SupabaseVerdict } from "./verdict.js";

const API = "https://api.supabase.com/v1";

/**
 * Build the skill for one Supabase triage verdict.
 * @param v Supabase verdict
 */
export function buildSkill(v: SupabaseVerdict): Skill {
  const c = v.verdict.confidence;
  const ref = encodeURIComponent(v.projectRef);
  const auth = `-H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"`;
  const actions: NextAction[] = [];
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

  if (v.rootCause === "POSTGREST_DB") {
    actions.push({
      action: "Find and clear the database blocker (long-running queries, lock holders, connection saturation)",
      when: `root cause POSTGREST_DB: ${v.topPath ?? "/rest/v1"} holds ${pct(v.topPathShare)} of sampled 5xx${v.topStatus ? ` (mostly ${v.topStatus})` : ""}, ${v.failed5xx} 5xx in window`,
      expected_outcome: "Blocking PIDs / saturated pool identified; terminating the blocker or scaling the pool drops PostgREST 5xx to baseline within minutes.",
      command: `supabase inspect db long-running-queries --db-url "$SUPABASE_DB_URL" && supabase inspect db locks --db-url "$SUPABASE_DB_URL" && psql "$SUPABASE_DB_URL" -c "select count(*) filter (where state='active') active, count(*) total, (select setting::int from pg_settings where name='max_connections') max from pg_stat_activity;"`,
    });
  }
  if (v.rootCause === "EDGE_FUNCTION") {
    const slug = v.worstFunction?.function_id ?? surfaceSlug(v.topPath) ?? "<FUNCTION_SLUG>";
    actions.push({
      action: `Redeploy the last known-good version of edge function ${slug}`,
      when: v.worstFunction ? `function ${v.worstFunction.name} error rate ${v.worstFunction.error_rate}% (> 2%) or avg ${v.worstFunction.avg_duration_ms} ms (> 1000)` : `${v.topPath} holds ${pct(v.topPathShare)} of sampled 5xx`,
      expected_outcome: "Function error rate back under 2% on the next invocation window.",
      command: `git checkout <LAST_GOOD_SHA> -- supabase/functions/${slug} && supabase functions deploy ${slug} --project-ref ${v.projectRef}`,
    });
  }
  if (v.rootCause === "AUTH") {
    actions.push({
      action: "Check auth rate limits and provider config",
      when: `root cause AUTH: ${v.topPath} holds ${pct(v.topPathShare)} of sampled errors`,
      expected_outcome: "See whether rate limits / SMTP / OAuth provider explain the auth failures.",
      command: `curl -s "${API}/projects/${ref}/config/auth" ${auth} | jq '{rate_limit_email_sent, rate_limit_token_refresh, rate_limit_verify, smtp_host, external_email_enabled}'`,
    });
  }
  if (v.code === "CLIENT_ERROR_SURGE") {
    actions.push({
      action: "Treat as a client/integration bug, not an outage — find the caller sending bad requests",
      when: "4xx ≥ 5% of requests while 5xx < 1%",
      expected_outcome: "One client version / API key responsible for the 4xx surge.",
      command: `curl -s -G "${API}/projects/${ref}/analytics/endpoints/logs.all" ${auth} --data-urlencode ${shq("sql=select request.path, response.status_code, count(*) c from edge_logs cross join unnest(metadata) m cross join unnest(m.request) request cross join unnest(m.response) response where response.status_code >= 400 group by 1,2 order by c desc limit 20")}`,
    });
  }
  if (v.code !== "HEALTHY") {
    actions.push({
      action: "Pull the raw 5xx edge logs for the top path",
      when: `${v.failed5xx} 5xx of ${v.total} requests in the window`,
      expected_outcome: "Exact error messages and timings for the failing route.",
      command: `curl -s -G "${API}/projects/${ref}/analytics/endpoints/logs.all" ${auth} --data-urlencode ${shq(`sql=select timestamp, event_message from edge_logs cross join unnest(metadata) m cross join unnest(m.response) response where response.status_code >= 500 order by timestamp desc limit 50`)}`,
    });
  }
  actions.push(...crossSystemActions(v.verdict.join, v.config, c, TOOL));

  return {
    intent: "Decide whether a Supabase project has a server-side incident right now, which Supabase surface owns it (PostgREST/DB, Auth, Storage, Edge Function, Realtime) and whether the Cloudflare edge or the calling service is where it really breaks.",
    how_to_read: "Onset compares the last third of the window (≥15 min) against the first two thirds (mean+3σ of 5xx per bucket). Concentration = share of sampled 5xx log lines on the top normalized path; ≥50% means one surface owns the incident. Join adds Cloudflare 5xx (edge vs origin) and the calling service's Datadog error rate. Confidence = evidence minus listed degraded penalties.",
    next_actions: actions,
    caveats: [
      "Supabase analytics have no server-side filtering here; logs are a sample (latest ≤100 error lines).",
      "Impact counts 5xx only; 4xx are treated as caller errors.",
      "DB commands need SUPABASE_DB_URL (direct connection string) and the Supabase CLI on the responder's machine.",
      "Read-only: every command is for a human to run.",
    ],
  };
}
