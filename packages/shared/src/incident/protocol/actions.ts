// Cross-system next actions shared by every incident tool. Commands are exact and
// runnable; values the tool could not know are <ANGLE_BRACKETED> placeholders.

import type { CorrelateConfig, JoinReport } from "./correlate.js";
import type { NextAction } from "./skill.js";
import { shq } from "./skill.js";

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/**
 * Edge / APM drill-downs and "close the blind spot" actions derived from a join report.
 * @param j the join report
 * @param cfg the correlate config that produced it
 * @param confidence final confidence (drives the re-run action)
 * @param toolName MCP tool name used in the re-run command
 * @returns actions whose `when` cites the computed values
 */
export function crossSystemActions(j: JoinReport, cfg: CorrelateConfig | undefined, confidence: number, toolName: string): NextAction[] {
  const out: NextAction[] = [];
  const zone = cfg?.cloudflare_zone_id ?? "<ZONE_ID>";
  if (j.edge && j.locus === "edge") {
    out.push({
      action: `Inspect Cloudflare-generated errors at colo ${j.edge.top_colo ?? "?"} / path ${j.edge.top_path ?? "?"} (WAF, Worker exceptions, 52x)`,
      when: `locus=EDGE: edge-only share ${pct(j.edge.edge_only_share)} ≥ 50% and 5xx rate ${pct(j.edge.incident_5xx_rate)} ≥ 2× baseline ${pct(j.edge.baseline_5xx_rate)}`,
      expected_outcome: "Identify the edge rule / Worker deploy / origin-unreachable condition producing the 5xx without touching origin code.",
      command: `curl -s https://api.cloudflare.com/client/v4/graphql -H "Authorization: Bearer $CF_API_TOKEN" -H 'Content-Type: application/json' --data ${shq(JSON.stringify({ query: `{viewer{zones(filter:{zoneTag:"${zone}"}){httpRequestsAdaptiveGroups(limit:20,filter:{datetime_geq:"<SINCE_ISO>",edgeResponseStatus_geq:500},orderBy:[count_DESC]){count dimensions{edgeResponseStatus originResponseStatus coloCode clientRequestPath}}}}}` }))}`,
    });
  }
  if (j.edge && j.locus === "origin") {
    out.push({
      action: "Check origin health behind Cloudflare (load balancer pool, instance saturation) — APM shows no matching error jump",
      when: `locus=ORIGIN: Cloudflare 5xx rate ${pct(j.edge.incident_5xx_rate)} vs baseline ${pct(j.edge.baseline_5xx_rate)} while APM error rate did not double`,
      expected_outcome: "Find the un-instrumented hop (LB, ingress, sidecar) returning 5xx.",
      command: `curl -s "https://api.cloudflare.com/client/v4/zones/${zone}/load_balancers" -H "Authorization: Bearer $CF_API_TOKEN"`,
    });
  }
  if (j.apm && (j.locus === "app" || j.apm.incident_error_rate > j.apm.baseline_error_rate)) {
    const svc = cfg?.datadog_service ?? "<SERVICE>";
    out.push({
      action: `Pull the failing Datadog spans for ${svc} and group by resource to find the code path`,
      when: `Datadog error rate ${pct(j.apm.incident_error_rate)} vs baseline ${pct(j.apm.baseline_error_rate)} (${j.apm.incident_errors} errors in window)`,
      expected_outcome: "Top failing resource + exception type, linkable to the provider evidence above.",
      command: `curl -s -X POST "https://api.datadoghq.com/api/v2/spans/analytics/aggregate" -H "DD-API-KEY: $DD_API_KEY" -H "DD-APPLICATION-KEY: $DD_APP_KEY" -H 'Content-Type: application/json' --data ${shq(JSON.stringify({ data: { type: "aggregate_request", attributes: { compute: [{ aggregation: "count" }], filter: { query: `service:${svc} status:error`, from: "now-1h", to: "now" }, group_by: [{ facet: "resource_name", limit: 10 }] } } }))}`,
    });
  }
  const missing = j.outcomes.filter((o) => o.status !== "ok");
  if (missing.length > 0) {
    const lost = missing.reduce((a, o) => a + o.penalty, 0);
    const needs = missing.map((o) => o.provider === "cloudflare" ? "CF-API-TOKEN header + correlate.cloudflare_zone_id" : o.provider === "datadog" ? "DD-API-KEY + DD-APPLICATION-KEY headers + correlate.datadog_service" : `${o.provider} access`);
    out.push({
      action: `Close the blind spot: re-run with ${[...new Set(needs)].join("; ")}`,
      when: `${missing.length} signal(s) missing (${missing.map((o) => `${o.signal}:${o.status}`).join(", ")}) cost −${lost.toFixed(2)} confidence; final confidence ${confidence.toFixed(2)}`,
      expected_outcome: `Confidence recovers by up to ${lost.toFixed(2)} and the failure locus is confirmed across systems.`,
      command: `curl -s "$HUGR_MCP_URL" -H "Authorization: Bearer $HUGR_TOKEN" -H "CF-API-TOKEN: $CF_API_TOKEN" -H "DD-API-KEY: $DD_API_KEY" -H "DD-APPLICATION-KEY: $DD_APP_KEY" -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${toolName}","arguments":{"…":"…","correlate":{"cloudflare_zone_id":"<ZONE_ID>","datadog_service":"<SERVICE>"}}}}'`,
    });
  }
  return out;
}
