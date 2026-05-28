import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "./adapter/client.js";

import { tool as t_kinesis_consumer_status } from "./tools/tl_kinesis_consumer_status/index.js";
import { tool as t_kinesis_shard_utilization } from "./tools/tl_kinesis_shard_utilization/index.js";
import { tool as t_kinesis_stream_health } from "./tools/tl_kinesis_stream_health/index.js";
import { tool as t_mq_broker_health } from "./tools/tl_mq_broker_health/index.js";
import { tool as t_mq_queue_depth } from "./tools/tl_mq_queue_depth/index.js";
import { tool as t_msk_broker_status } from "./tools/tl_msk_broker_status/index.js";
import { tool as t_msk_cluster_health } from "./tools/tl_msk_cluster_health/index.js";
import { tool as t_msk_topic_config } from "./tools/tl_msk_topic_config/index.js";

export const tools: ToolModule<unknown, AwsStreamingProvider>[] = [
  t_kinesis_consumer_status,
  t_kinesis_shard_utilization,
  t_kinesis_stream_health,
  t_mq_broker_health,
  t_mq_queue_depth,
  t_msk_broker_status,
  t_msk_cluster_health,
  t_msk_topic_config,
];

export const toolByName: Record<string, ToolModule<unknown, AwsStreamingProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
