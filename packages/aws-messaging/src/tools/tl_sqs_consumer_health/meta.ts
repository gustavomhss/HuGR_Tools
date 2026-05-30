// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "aws_messaging_sqs_consumer_health" as const,
  description: `Returns message counts (visible, in-flight, delayed) and visibility timeout for a single SQS queue. Does not return throughput metrics or consumer lag rates — use tl_queue_depth_monitor for depth threshold alerts.`,
};
