import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import type { MskClusterHealthParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListClustersV2Command,
  DescribeClusterV2Command,
} from "@aws-sdk/client-kafka";

export const mskClusterHealthHandler = async (
  rawParams: MskClusterHealthParams,
  ctx: ToolContext<AwsStreamingProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MskClusterHealthParams;

  if (params.cluster_arn) {
    // Single cluster detailed health
    const resp = await ctx.provider.kafka.send(
      new DescribeClusterV2Command({ ClusterArn: params.cluster_arn }),
    ).catch((err: Error) => {
      if (err.name === "NotFoundException") {
        throw noDataError(params.cluster_arn!, "MSK clusters");
      }
      throw err;
    });

    const info = resp.ClusterInfo;
    if (!info) throw noDataError(params.cluster_arn, "MSK clusters");

    const safeName = sanitizeForOutput(info.ClusterName ?? "unknown");
    const state = sanitizeForOutput(info.State ?? "unknown");
    const clusterType = sanitizeForOutput(info.ClusterType ?? "PROVISIONED");

    const sections: string[] = [];
    sections.push(`## MSK Cluster: ${safeName}`);
    sections.push(`State: ${state} | Type: ${clusterType}`);
    sections.push(`ARN: ${sanitizeForOutput(info.ClusterArn ?? "")}`);

    const provisioned = info.Provisioned;
    if (provisioned) {
      const kafkaVersion = sanitizeForOutput(provisioned.CurrentBrokerSoftwareInfo?.KafkaVersion ?? "unknown");
      const brokerCount = provisioned.NumberOfBrokerNodes ?? 0;
      const brokerType = sanitizeForOutput(provisioned.BrokerNodeGroupInfo?.InstanceType ?? "unknown");
      const storageGB = provisioned.BrokerNodeGroupInfo?.StorageInfo?.EbsStorageInfo?.VolumeSize ?? 0;
      const azCount = provisioned.BrokerNodeGroupInfo?.ClientSubnets?.length ?? 0;

      sections.push(`\n## Broker Configuration`);
      sections.push(`Kafka Version: ${kafkaVersion}`);
      sections.push(`Brokers: ${brokerCount} x ${brokerType}`);
      sections.push(`Storage: ${storageGB}GB per broker`);
      sections.push(`AZs: ${azCount}`);

      // Encryption
      sections.push(`\n## Security`);
      const encTransit = provisioned.EncryptionInfo?.EncryptionInTransit?.ClientBroker ?? "TLS";
      const encAtRest = !!provisioned.EncryptionInfo?.EncryptionAtRest?.DataVolumeKMSKeyId;
      sections.push(`Encryption in transit: ${sanitizeForOutput(encTransit)}`);
      sections.push(`Encryption at rest: ${encAtRest ? "KMS" : "AWS-managed"}`);

      // Monitoring
      const monitoring = provisioned.EnhancedMonitoring ?? "DEFAULT";
      sections.push(`\n## Monitoring`);
      sections.push(`Level: ${sanitizeForOutput(monitoring)}`);

      // Health assessment
      sections.push(`\n## Health Assessment`);
      const risks: string[] = [];
      if (state !== "ACTIVE") risks.push(`Cluster state is ${state} (not ACTIVE)`);
      if (encTransit === "PLAINTEXT") risks.push("SECURITY: In-transit encryption is PLAINTEXT");
      if (brokerCount < 3) risks.push(`Only ${brokerCount} broker(s). Minimum 3 recommended for HA.`);
      if (monitoring === "DEFAULT") risks.push("Enhanced monitoring is DEFAULT (basic only). Consider PER_BROKER or PER_TOPIC_PER_BROKER.");
      if (storageGB > 0 && storageGB < 100) risks.push(`Low storage per broker (${storageGB}GB). Monitor disk usage.`);

      if (risks.length === 0) {
        sections.push("Health: GOOD");
      } else if (risks.length <= 2) {
        sections.push("Health: WARNING");
        for (const r of risks) sections.push(`  - ${r}`);
      } else {
        sections.push("Health: CRITICAL");
        for (const r of risks) sections.push(`  - ${r}`);
      }
    }

    const serverless = info.Serverless;
    if (serverless) {
      sections.push(`\n## Serverless Configuration`);
      const vpcConfigs = serverless.VpcConfigs ?? [];
      sections.push(`VPC Configs: ${vpcConfigs.length}`);
      for (const vpc of vpcConfigs) {
        const subnets = vpc.SubnetIds?.length ?? 0;
        const sgs = vpc.SecurityGroupIds?.length ?? 0;
        sections.push(`  Subnets: ${subnets}, Security Groups: ${sgs}`);
      }
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_msk_broker_status to inspect individual broker nodes",
        "Use tl_msk_topic_config to check topic configurations",
      ],
      pagination,
    };
  }

  // List all clusters
  const listResp = await ctx.provider.kafka.send(new ListClustersV2Command({ MaxResults: 100 }));
  const clusters = listResp.ClusterInfoList ?? [];

  if (clusters.length === 0) {
    throw noDataError("MSK clusters", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## MSK Cluster Inventory (${clusters.length})`);

  for (const c of clusters) {
    const name = sanitizeForOutput(c.ClusterName ?? "unknown");
    const state = sanitizeForOutput(c.State ?? "unknown");
    const clusterType = sanitizeForOutput(c.ClusterType ?? "PROVISIONED");
    const flag = state === "ACTIVE" ? "" : " [!]";
    sections.push(`  ${name}: ${state} | ${clusterType}${flag}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, clusters.length, clusters.length, 0,
  );

  return {
    content: trimmed,
    hints: ["Use tl_msk_cluster_health with cluster_arn for detailed cluster health"],
    pagination,
  };
};
