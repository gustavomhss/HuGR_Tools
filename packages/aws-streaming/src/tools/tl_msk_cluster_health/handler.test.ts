import { describe, it, expect, vi, afterEach } from "vitest";
import { mskClusterHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kafka", () => ({
  KafkaClient: vi.fn(function() {}),
  ListClustersV2Command: vi.fn(function() {}),
  DescribeClusterV2Command: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      kinesis: { send: vi.fn() },
      kafka: { send: vi.fn() },
      mq: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("mskClusterHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed health for a specific cluster", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send.mockResolvedValueOnce({
      ClusterInfo: {
        ClusterName: "prod-kafka",
        State: "ACTIVE",
        ClusterType: "PROVISIONED",
        ClusterArn: "arn:aws:kafka:us-east-1:123:cluster/prod-kafka/abc",
        Provisioned: {
          CurrentBrokerSoftwareInfo: { KafkaVersion: "3.6.0" },
          NumberOfBrokerNodes: 3,
          BrokerNodeGroupInfo: {
            InstanceType: "kafka.m5.large",
            StorageInfo: { EbsStorageInfo: { VolumeSize: 500 } },
            ClientSubnets: ["sub-1", "sub-2", "sub-3"],
          },
          EncryptionInfo: {
            EncryptionInTransit: { ClientBroker: "TLS" },
            EncryptionAtRest: { DataVolumeKMSKeyId: "arn:aws:kms:us-east-1:123:key/abc" },
          },
          EnhancedMonitoring: "PER_BROKER",
        },
      },
    });

    const result = await mskClusterHealthHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/prod-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("prod-kafka");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("3.6.0");
    expect(result.content).toContain("kafka.m5.large");
    expect(result.content).toContain("500GB");
    expect(result.content).toContain("GOOD");
  });

  it("lists all clusters when no cluster_arn provided", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send.mockResolvedValueOnce({
      ClusterInfoList: [
        { ClusterName: "prod-kafka", State: "ACTIVE", ClusterType: "PROVISIONED" },
        { ClusterName: "dev-kafka", State: "ACTIVE", ClusterType: "SERVERLESS" },
      ],
    });

    const result = await mskClusterHealthHandler({}, ctx);

    expect(result.content).toContain("prod-kafka");
    expect(result.content).toContain("dev-kafka");
    expect(result.content).toContain("2");
  });

  it("throws noDataError when no clusters exist", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send.mockResolvedValueOnce({ ClusterInfoList: [] });

    await expect(mskClusterHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("flags security risks for plaintext encryption", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send.mockResolvedValueOnce({
      ClusterInfo: {
        ClusterName: "insecure-kafka",
        State: "ACTIVE",
        ClusterType: "PROVISIONED",
        ClusterArn: "arn:aws:kafka:us-east-1:123:cluster/insecure-kafka/abc",
        Provisioned: {
          CurrentBrokerSoftwareInfo: { KafkaVersion: "2.8.1" },
          NumberOfBrokerNodes: 2,
          BrokerNodeGroupInfo: {
            InstanceType: "kafka.t3.small",
            StorageInfo: { EbsStorageInfo: { VolumeSize: 50 } },
            ClientSubnets: ["sub-1", "sub-2"],
          },
          EncryptionInfo: {
            EncryptionInTransit: { ClientBroker: "PLAINTEXT" },
          },
          EnhancedMonitoring: "DEFAULT",
        },
      },
    });

    const result = await mskClusterHealthHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/insecure-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("PLAINTEXT");
    expect(result.content).toContain("2 broker");
  });
});
