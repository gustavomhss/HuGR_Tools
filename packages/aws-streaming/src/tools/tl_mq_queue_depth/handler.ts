import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { MqQueueDepthParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeBrokerCommand } from "@aws-sdk/client-mq";

export const mqQueueDepthHandler = async (
  rawParams: MqQueueDepthParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "broker_id");
  const params = rawParams as unknown as MqQueueDepthParams;

  const resp = await ctx.provider.mq.send(
    new DescribeBrokerCommand({ BrokerId: params.broker_id }),
  ).catch((err: Error) => {
    if (err.name === "NotFoundException") {
      throw noDataError(params.broker_id, "Amazon MQ brokers");
    }
    throw err;
  });

  const safeName = sanitizeForOutput(resp.BrokerName ?? "unknown");
  const engine = sanitizeForOutput(resp.EngineType ?? "unknown");
  const state = sanitizeForOutput(resp.BrokerState ?? "unknown");
  const instanceType = sanitizeForOutput(resp.HostInstanceType ?? "unknown");

  const sections: string[] = [];
  sections.push(`## Amazon MQ Queue Depth: ${safeName}`);
  sections.push(`Engine: ${engine} | State: ${state} | Instance: ${instanceType}`);

  // Extract endpoint info for queue access
  const instances = resp.BrokerInstances ?? [];
  const endpoints: string[] = [];
  for (const inst of instances) {
    for (const ep of inst.Endpoints ?? []) {
      endpoints.push(sanitizeForOutput(ep));
    }
  }

  if (endpoints.length > 0) {
    sections.push(`\n## Broker Endpoints (${endpoints.length})`);
    for (const ep of endpoints) {
      // Classify endpoint type
      let epType = "unknown";
      if (ep.includes("amqps://") || ep.includes(":5671")) epType = "AMQPS";
      else if (ep.includes("amqp://") || ep.includes(":5672")) epType = "AMQP";
      else if (ep.includes("stomp+ssl://") || ep.includes(":61614")) epType = "STOMP+SSL";
      else if (ep.includes("stomp://") || ep.includes(":61613")) epType = "STOMP";
      else if (ep.includes("ssl://") || ep.includes(":61617")) epType = "OpenWire+SSL";
      else if (ep.includes("tcp://") || ep.includes(":61616")) epType = "OpenWire";
      else if (ep.includes("wss://") || ep.includes(":61619")) epType = "WSS";
      else if (ep.includes("mqtt+ssl://") || ep.includes(":8883")) epType = "MQTT+SSL";
      else if (ep.includes("https://")) epType = "Web Console";
      sections.push(`  ${epType}: ${ep}`);
    }
  }

  // Broker configuration details for queue inference
  const configs = resp.Configurations;
  if (configs?.Current) {
    sections.push(`\n## Configuration`);
    sections.push(`  Active Config Revision: ${configs.Current.Revision ?? "?"}`);
    if (configs.Pending) {
      sections.push(`  Pending Config Revision: ${configs.Pending.Revision ?? "?"}`);
    }
  }

  // Users (consumers/producers)
  const users = resp.Users ?? [];
  sections.push(`\n## Users / Consumers (${users.length})`);
  if (users.length === 0) {
    sections.push("  No users configured.");
  } else {
    for (const u of users.slice(0, 20)) {
      const uName = sanitizeForOutput(u.Username ?? "");
      const pending = u.PendingChange ? ` [${sanitizeForOutput(u.PendingChange)}]` : "";
      sections.push(`  ${uName}${pending}`);
    }
    if (users.length > 20) {
      sections.push(`  ... and ${users.length - 20} more users`);
    }
  }

  // Logs
  const logs = resp.Logs;
  if (logs) {
    sections.push(`\n## Logging`);
    sections.push(`  General: ${logs.General ? "ENABLED" : "disabled"}`);
    sections.push(`  Audit: ${logs.Audit ? "ENABLED" : "disabled"}`);
    if (logs.GeneralLogGroup) sections.push(`  General Log Group: ${sanitizeForOutput(logs.GeneralLogGroup)}`);
    if (logs.AuditLogGroup) sections.push(`  Audit Log Group: ${sanitizeForOutput(logs.AuditLogGroup)}`);
  }

  // Assessment
  sections.push("\n## Queue Depth Assessment");
  sections.push("NOTE: Amazon MQ does not expose queue metrics via the control plane API.");
  sections.push("Queue depths must be monitored via:");

  if (engine === "ACTIVEMQ") {
    sections.push("  - ActiveMQ Web Console (https endpoint above)");
    sections.push("  - CloudWatch metrics: QueueSize, EnqueueCount, DequeueCount");
    sections.push("  - JMX over STOMP/OpenWire endpoint");
  } else if (engine === "RABBITMQ") {
    sections.push("  - RabbitMQ Management UI (https endpoint above)");
    sections.push("  - CloudWatch metrics: QueueCount, MessageCount, ConsumerCount");
    sections.push("  - RabbitMQ Management HTTP API (/api/queues)");
  } else {
    sections.push("  - CloudWatch metrics for this broker");
    sections.push("  - Management console endpoint (if available above)");
  }

  const risks: string[] = [];
  if (state !== "RUNNING") risks.push(`Broker is ${state} (not RUNNING)`);
  if (!logs?.General) risks.push("General logging is disabled");
  if (!logs?.Audit) risks.push("Audit logging is disabled");
  if (users.length === 0) risks.push("No users configured (cannot produce or consume messages)");

  if (risks.length > 0) {
    sections.push("\n## Risks");
    for (const r of risks) sections.push(`  - ${r}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_mq_broker_health for overall broker health assessment",
      `Monitor queue depths via CloudWatch metrics for ${engine} broker`,
      ...(endpoints.some((e) => e.includes("https://"))
        ? [`Access the ${engine} management console via the https endpoint above`]
        : []),
    ],
    pagination,
  };
};
