#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { alarmTriageHandler } from "./src/tools/tl_alarm_triage/handler.js";
import { describeAlarmsHandler } from "./src/tools/tl_describe_alarms/handler.js";
import { describeLogGroupsHandler } from "./src/tools/tl_describe_log_groups/handler.js";
import { describeLogStreamsHandler } from "./src/tools/tl_describe_log_streams/handler.js";
import { filterLogEventsHandler } from "./src/tools/tl_filter_log_events/handler.js";
import { getDashboardHandler } from "./src/tools/tl_get_dashboard/handler.js";
import { getLogEventsHandler } from "./src/tools/tl_get_log_events/handler.js";
import { getMetricDataHandler } from "./src/tools/tl_get_metric_data/handler.js";
import { getMetricStatisticsHandler } from "./src/tools/tl_get_metric_statistics/handler.js";
import { getQueryResultsHandler } from "./src/tools/tl_get_query_results/handler.js";
import { listDashboardsHandler } from "./src/tools/tl_list_dashboards/handler.js";
import { listMetricsHandler } from "./src/tools/tl_list_metrics/handler.js";
import { logErrorInvestigationHandler } from "./src/tools/tl_log_error_investigation/handler.js";
import { metricAnomalyCheckHandler } from "./src/tools/tl_metric_anomaly_check/handler.js";

registerTool("tl_alarm_triage", alarmTriageHandler);
registerTool("tl_describe_alarms", describeAlarmsHandler);
registerTool("tl_describe_log_groups", describeLogGroupsHandler);
registerTool("tl_describe_log_streams", describeLogStreamsHandler);
registerTool("tl_filter_log_events", filterLogEventsHandler);
registerTool("tl_get_dashboard", getDashboardHandler);
registerTool("tl_get_log_events", getLogEventsHandler);
registerTool("tl_get_metric_data", getMetricDataHandler);
registerTool("tl_get_metric_statistics", getMetricStatisticsHandler);
registerTool("tl_get_query_results", getQueryResultsHandler);
registerTool("tl_list_dashboards", listDashboardsHandler);
registerTool("tl_list_metrics", listMetricsHandler);
registerTool("tl_log_error_investigation", logErrorInvestigationHandler);
registerTool("tl_metric_anomaly_check", metricAnomalyCheckHandler);

const rl = readline.createInterface({ input: process.stdin });
const env: Record<string, unknown> = {
  AWS_REGION: process.env["AWS_REGION"] ?? "us-east-1",
  AWS_ACCESS_KEY_ID: process.env["AWS_ACCESS_KEY_ID"] ?? "",
  AWS_SECRET_ACCESS_KEY: process.env["AWS_SECRET_ACCESS_KEY"] ?? "",
};

rl.on("line", async (line) => {
  if (!line.trim()) return;
  try {
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: line,
    });
    const response = await handleRequest(request, env);
    const body = await response.text();
    process.stdout.write(body + "\n");
  } catch (err) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: (err as Error).message } }) + "\n");
  }
});
process.stderr.write("aws-cloudwatch MCP Server running (stdio)\n");
