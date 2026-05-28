import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { MskBrokerStatusParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListNodesCommand,
  GetBootstrapBrokersCommand,
} from "@aws-sdk/client-kafka";

export const mskBrokerStatusHandler = async (
  rawParams: MskBrokerStatusParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "cluster_arn");
  const params = rawParams as unknown as MskBrokerStatusParams;

  const [nodesResp, bootstrapResp] = await Promise.allSettled([
    ctx.provider.kafka.send(new ListNodesCommand({ ClusterArn: params.cluster_arn, MaxResults: 100 })),
    ctx.provider.kafka.send(new GetBootstrapBrokersCommand({ ClusterArn: params.cluster_arn })),
  ]);

  if (nodesResp.status === "rejected") {
    const err = nodesResp.reason as Error;
    if (err.name === "NotFoundException") {
      throw noDataError(params.cluster_arn, "MSK clusters");
    }
    throw err;
  }

  const nodes = nodesResp.value.NodeInfoList ?? [];
  if (nodes.length === 0) {
    throw noDataError("broker nodes", "this MSK cluster");
  }

  const clusterName = sanitizeForOutput(
    params.cluster_arn.split("/")[1] ?? params.cluster_arn,
  );

  const sections: string[] = [];
  sections.push(`## MSK Broker Nodes: ${clusterName} (${nodes.length})`);

  // Bootstrap brokers
  if (bootstrapResp.status === "fulfilled") {
    const b = bootstrapResp.value;
    sections.push("\n## Bootstrap Brokers");
    if (b.BootstrapBrokerStringTls) {
      sections.push(`  TLS: ${sanitizeForOutput(b.BootstrapBrokerStringTls)}`);
    }
    if (b.BootstrapBrokerStringSaslScram) {
      sections.push(`  SASL/SCRAM: ${sanitizeForOutput(b.BootstrapBrokerStringSaslScram)}`);
    }
    if (b.BootstrapBrokerStringSaslIam) {
      sections.push(`  SASL/IAM: ${sanitizeForOutput(b.BootstrapBrokerStringSaslIam)}`);
    }
    if (b.BootstrapBrokerString) {
      sections.push(`  Plaintext: ${sanitizeForOutput(b.BootstrapBrokerString)}`);
    }
    if (b.BootstrapBrokerStringPublicTls) {
      sections.push(`  Public TLS: ${sanitizeForOutput(b.BootstrapBrokerStringPublicTls)}`);
    }
    if (b.BootstrapBrokerStringPublicSaslScram) {
      sections.push(`  Public SASL/SCRAM: ${sanitizeForOutput(b.BootstrapBrokerStringPublicSaslScram)}`);
    }
    if (b.BootstrapBrokerStringPublicSaslIam) {
      sections.push(`  Public SASL/IAM: ${sanitizeForOutput(b.BootstrapBrokerStringPublicSaslIam)}`);
    }
    if (b.BootstrapBrokerStringVpcConnectivityTls) {
      sections.push(`  VPC Connectivity TLS: ${sanitizeForOutput(b.BootstrapBrokerStringVpcConnectivityTls)}`);
    }
    if (b.BootstrapBrokerStringVpcConnectivitySaslScram) {
      sections.push(`  VPC Connectivity SASL/SCRAM: ${sanitizeForOutput(b.BootstrapBrokerStringVpcConnectivitySaslScram)}`);
    }
    if (b.BootstrapBrokerStringVpcConnectivitySaslIam) {
      sections.push(`  VPC Connectivity SASL/IAM: ${sanitizeForOutput(b.BootstrapBrokerStringVpcConnectivitySaslIam)}`);
    }
  }

  // Node details
  sections.push("\n## Broker Details");
  const brokerNodes = nodes.filter((n) => n.NodeType === "BROKER");
  const otherNodes = nodes.filter((n) => n.NodeType !== "BROKER");

  for (const node of brokerNodes) {
    const broker = node.BrokerNodeInfo;
    if (!broker) continue;

    const brokerId = broker.BrokerId ?? "?";
    const subnet = sanitizeForOutput(broker.ClientSubnet ?? "unknown");
    const ip = sanitizeForOutput(broker.ClientVpcIpAddress ?? "unknown");
    const volumeSize = broker.CurrentBrokerSoftwareInfo?.KafkaVersion
      ? sanitizeForOutput(broker.CurrentBrokerSoftwareInfo.KafkaVersion)
      : "";
    const enis = broker.Endpoints?.length ?? 0;

    sections.push(`\n  Broker ${brokerId}:`);
    sections.push(`    Subnet: ${subnet}`);
    sections.push(`    VPC IP: ${ip}`);
    sections.push(`    Endpoints: ${enis}`);
    if (volumeSize) sections.push(`    Kafka: ${volumeSize}`);
  }

  if (otherNodes.length > 0) {
    sections.push(`\n  Other node types: ${otherNodes.length}`);
  }

  // Assessment
  sections.push("\n## Assessment");
  const azs = new Set(brokerNodes.map((n) => n.BrokerNodeInfo?.ClientSubnet).filter(Boolean));
  if (azs.size < 2) {
    sections.push("WARNING: Brokers are in fewer than 2 AZs. Not highly available.");
  } else if (azs.size >= 3) {
    sections.push(`Brokers spread across ${azs.size} AZs. Good availability.`);
  } else {
    sections.push(`Brokers in ${azs.size} AZs.`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, nodes.length, nodes.length, 0,
  );

  return {
    content: trimmed,
    hints: [
      "Use tl_msk_cluster_health for overall cluster health",
      "Use tl_msk_topic_config to check topic-level configurations",
    ],
    pagination,
  };
};
