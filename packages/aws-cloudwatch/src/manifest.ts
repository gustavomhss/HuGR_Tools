import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "./adapter/client.js";

import { tool as t_alarm_triage } from "./tools/tl_alarm_triage/index.js";
import { tool as t_describe_alarms } from "./tools/tl_describe_alarms/index.js";
import { tool as t_describe_log_groups } from "./tools/tl_describe_log_groups/index.js";
import { tool as t_describe_log_streams } from "./tools/tl_describe_log_streams/index.js";
import { tool as t_filter_log_events } from "./tools/tl_filter_log_events/index.js";
import { tool as t_get_dashboard } from "./tools/tl_get_dashboard/index.js";
import { tool as t_get_log_events } from "./tools/tl_get_log_events/index.js";
import { tool as t_get_metric_data } from "./tools/tl_get_metric_data/index.js";
import { tool as t_get_metric_statistics } from "./tools/tl_get_metric_statistics/index.js";
import { tool as t_get_query_results } from "./tools/tl_get_query_results/index.js";
import { tool as t_list_dashboards } from "./tools/tl_list_dashboards/index.js";
import { tool as t_list_metrics } from "./tools/tl_list_metrics/index.js";
import { tool as t_log_error_investigation } from "./tools/tl_log_error_investigation/index.js";
import { tool as t_metric_anomaly_check } from "./tools/tl_metric_anomaly_check/index.js";

export const tools: ToolModule<unknown, AwsCloudWatchProvider>[] = [
  t_alarm_triage,
  t_describe_alarms,
  t_describe_log_groups,
  t_describe_log_streams,
  t_filter_log_events,
  t_get_dashboard,
  t_get_log_events,
  t_get_metric_data,
  t_get_metric_statistics,
  t_get_query_results,
  t_list_dashboards,
  t_list_metrics,
  t_log_error_investigation,
  t_metric_anomaly_check,
];

export const toolByName: Record<string, ToolModule<unknown, AwsCloudWatchProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
