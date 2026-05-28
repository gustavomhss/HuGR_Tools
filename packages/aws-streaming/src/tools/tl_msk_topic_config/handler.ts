import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { MskTopicConfigParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeClusterV2Command,
  ListConfigurationsCommand,
  DescribeConfigurationCommand,
  DescribeConfigurationRevisionCommand,
} from "@aws-sdk/client-kafka";

export const mskTopicConfigHandler = async (
  rawParams: MskTopicConfigParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster_arn");
  const params = rawParams as unknown as MskTopicConfigParams;

  // Get cluster info to find the configuration ARN
  const clusterResp = await ctx.provider.kafka.send(
    new DescribeClusterV2Command({ ClusterArn: params.cluster_arn }),
  ).catch((err: Error) => {
    if (err.name === "NotFoundException") {
      throw noDataError(params.cluster_arn, "MSK clusters");
    }
    throw err;
  });

  const info = clusterResp.ClusterInfo;
  if (!info) throw noDataError(params.cluster_arn, "MSK clusters");

  const safeName = sanitizeForOutput(info.ClusterName ?? "unknown");
  const sections: string[] = [];
  sections.push(`## MSK Configuration: ${safeName}`);

  // Get the cluster's configuration
  const configArn = info.Provisioned?.CurrentBrokerSoftwareInfo?.ConfigurationArn;
  const configRevision = info.Provisioned?.CurrentBrokerSoftwareInfo?.ConfigurationRevision;

  if (configArn) {
    // Fetch the configuration details and revision
    const [configResp, revisionResp] = await Promise.allSettled([
      ctx.provider.kafka.send(new DescribeConfigurationCommand({ Arn: configArn })),
      configRevision
        ? ctx.provider.kafka.send(
            new DescribeConfigurationRevisionCommand({
              Arn: configArn,
              Revision: configRevision,
            }),
          )
        : Promise.reject(new Error("no revision")),
    ]);

    if (configResp.status === "fulfilled") {
      const cfg = configResp.value;
      sections.push(`\n## Active Configuration`);
      sections.push(`  Name: ${sanitizeForOutput(cfg.Name ?? "")}`);
      sections.push(`  ARN: ${sanitizeForOutput(cfg.Arn ?? "")}`);
      sections.push(`  Description: ${sanitizeForOutput(cfg.Description ?? "none")}`);
      sections.push(`  Latest Revision: ${cfg.LatestRevision?.Revision ?? "?"}`);
      sections.push(`  Active Revision: ${configRevision ?? "?"}`);

      const kafkaVersions = cfg.KafkaVersions ?? [];
      if (kafkaVersions.length > 0) {
        sections.push(`  Kafka Versions: ${kafkaVersions.map((v) => sanitizeForOutput(v)).join(", ")}`);
      }
    }

    if (revisionResp.status === "fulfilled") {
      const rev = revisionResp.value;
      const serverProperties = rev.ServerProperties;
      if (serverProperties) {
        sections.push(`\n## Server Properties (Revision ${configRevision})`);
        // ServerProperties is a Uint8Array, decode it
        const propsText = new TextDecoder().decode(serverProperties);
        const lines = propsText.split("\n").filter((l) => l.trim() && !l.startsWith("#"));

        if (lines.length === 0) {
          sections.push("  (default configuration, no custom properties)");
        } else {
          for (const line of lines.slice(0, 30)) {
            sections.push(`  ${sanitizeForOutput(line)}`);
          }
          if (lines.length > 30) {
            sections.push(`  ... and ${lines.length - 30} more properties`);
          }
        }

        // Analysis
        sections.push(`\n## Configuration Analysis`);
        const propsMap = new Map<string, string>();
        for (const line of lines) {
          const eqIdx = line.indexOf("=");
          if (eqIdx > 0) {
            propsMap.set(line.slice(0, eqIdx).trim(), line.slice(eqIdx + 1).trim());
          }
        }

        const warnings: string[] = [];
        const replicationFactor = propsMap.get("default.replication.factor");
        if (replicationFactor && parseInt(replicationFactor, 10) < 3) {
          warnings.push(`default.replication.factor=${replicationFactor} (recommend >= 3)`);
        }
        const minIsr = propsMap.get("min.insync.replicas");
        if (minIsr && parseInt(minIsr, 10) < 2) {
          warnings.push(`min.insync.replicas=${minIsr} (recommend >= 2)`);
        }
        const logRetention = propsMap.get("log.retention.hours");
        if (logRetention && parseInt(logRetention, 10) < 24) {
          warnings.push(`log.retention.hours=${logRetention} (less than 24h)`);
        }
        const autoCreate = propsMap.get("auto.create.topics.enable");
        if (autoCreate === "true") {
          warnings.push("auto.create.topics.enable=true (can cause topic sprawl)");
        }

        if (warnings.length === 0) {
          sections.push("No configuration concerns detected.");
        } else {
          for (const w of warnings) sections.push(`  WARNING: ${w}`);
        }
      }
    }
  } else {
    sections.push("\nUsing default Amazon MSK configuration (no custom configuration attached).");
  }

  // Also list available configurations
  const listResp = await ctx.provider.kafka.send(new ListConfigurationsCommand({ MaxResults: 20 }));
  const configs = listResp.Configurations ?? [];
  if (configs.length > 0) {
    sections.push(`\n## Available Configurations (${configs.length})`);
    for (const cfg of configs) {
      const name = sanitizeForOutput(cfg.Name ?? "");
      const rev = cfg.LatestRevision?.Revision ?? "?";
      const desc = sanitizeForOutput(cfg.Description ?? "");
      sections.push(`  ${name} (rev ${rev}): ${desc}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_msk_cluster_health for overall cluster health",
      "Use tl_msk_broker_status to inspect individual broker nodes",
      "Configuration changes require a rolling restart of brokers",
    ],
    pagination,
  };
};
