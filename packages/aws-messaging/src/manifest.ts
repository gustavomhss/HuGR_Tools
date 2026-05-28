import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "./adapter/client.js";

import { tool as t_cross_service_dead_letter } from "./tools/tl_cross_service_dead_letter/index.js";
import { tool as t_dlq_overflow_alert } from "./tools/tl_dlq_overflow_alert/index.js";
import { tool as t_event_rule_coverage } from "./tools/tl_event_rule_coverage/index.js";
import { tool as t_eventbridge_bus_overview } from "./tools/tl_eventbridge_bus_overview/index.js";
import { tool as t_eventbridge_replay_status } from "./tools/tl_eventbridge_replay_status/index.js";
import { tool as t_message_delivery_health } from "./tools/tl_message_delivery_health/index.js";
import { tool as t_queue_depth_monitor } from "./tools/tl_queue_depth_monitor/index.js";
import { tool as t_sfn_execution_timeline } from "./tools/tl_sfn_execution_timeline/index.js";
import { tool as t_sfn_state_machine_inventory } from "./tools/tl_sfn_state_machine_inventory/index.js";
import { tool as t_sns_delivery_status } from "./tools/tl_sns_delivery_status/index.js";
import { tool as t_sns_topic_inventory } from "./tools/tl_sns_topic_inventory/index.js";
import { tool as t_sqs_consumer_health } from "./tools/tl_sqs_consumer_health/index.js";
import { tool as t_sqs_queue_inventory } from "./tools/tl_sqs_queue_inventory/index.js";
import { tool as t_topic_subscription_audit } from "./tools/tl_topic_subscription_audit/index.js";
import { tool as t_workflow_execution_triage } from "./tools/tl_workflow_execution_triage/index.js";

export const tools: ToolModule<unknown, AwsMessagingProvider>[] = [
  t_cross_service_dead_letter,
  t_dlq_overflow_alert,
  t_event_rule_coverage,
  t_eventbridge_bus_overview,
  t_eventbridge_replay_status,
  t_message_delivery_health,
  t_queue_depth_monitor,
  t_sfn_execution_timeline,
  t_sfn_state_machine_inventory,
  t_sns_delivery_status,
  t_sns_topic_inventory,
  t_sqs_consumer_health,
  t_sqs_queue_inventory,
  t_topic_subscription_audit,
  t_workflow_execution_triage,
];

export const toolByName: Record<string, ToolModule<unknown, AwsMessagingProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
