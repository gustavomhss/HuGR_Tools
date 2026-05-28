import { describe, it, expect, vi, afterEach } from "vitest";
import { mskTopicConfigHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kafka", () => ({
  KafkaClient: vi.fn(function() {}),
  DescribeClusterV2Command: vi.fn(function() {}),
  ListConfigurationsCommand: vi.fn(function() {}),
  DescribeConfigurationCommand: vi.fn(function() {}),
  DescribeConfigurationRevisionCommand: vi.fn(function() {}),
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

describe("mskTopicConfigHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns configuration details for a cluster with custom config", async () => {
    const ctx = makeCtx();
    const serverProps = new TextEncoder().encode(
      "auto.create.topics.enable=false\ndefault.replication.factor=3\nmin.insync.replicas=2\nlog.retention.hours=168\n",
    );

    ctx.provider.kafka.send
      .mockResolvedValueOnce({
        ClusterInfo: {
          ClusterName: "prod-kafka",
          Provisioned: {
            CurrentBrokerSoftwareInfo: {
              ConfigurationArn: "arn:aws:kafka:us-east-1:123:configuration/my-config/abc",
              ConfigurationRevision: 2,
            },
          },
        },
      })
      .mockResolvedValueOnce({
        Name: "my-config",
        Arn: "arn:aws:kafka:us-east-1:123:configuration/my-config/abc",
        Description: "Production config",
        LatestRevision: { Revision: 3 },
        KafkaVersions: ["3.6.0"],
      })
      .mockResolvedValueOnce({ ServerProperties: serverProps })
      .mockResolvedValueOnce({ Configurations: [] });

    const result = await mskTopicConfigHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/prod-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("prod-kafka");
    expect(result.content).toContain("my-config");
    expect(result.content).toContain("replication.factor");
    expect(result.content).toContain("No configuration concerns");
  });

  it("throws on missing cluster_arn", async () => {
    const ctx = makeCtx();
    await expect(mskTopicConfigHandler({}, ctx)).rejects.toThrow();
  });

  it("warns about risky configuration values", async () => {
    const ctx = makeCtx();
    const serverProps = new TextEncoder().encode(
      "auto.create.topics.enable=true\ndefault.replication.factor=1\nmin.insync.replicas=1\nlog.retention.hours=6\n",
    );

    ctx.provider.kafka.send
      .mockResolvedValueOnce({
        ClusterInfo: {
          ClusterName: "risky-kafka",
          Provisioned: {
            CurrentBrokerSoftwareInfo: {
              ConfigurationArn: "arn:aws:kafka:us-east-1:123:configuration/risky/abc",
              ConfigurationRevision: 1,
            },
          },
        },
      })
      .mockResolvedValueOnce({
        Name: "risky",
        Arn: "arn:aws:kafka:us-east-1:123:configuration/risky/abc",
        LatestRevision: { Revision: 1 },
      })
      .mockResolvedValueOnce({ ServerProperties: serverProps })
      .mockResolvedValueOnce({ Configurations: [] });

    const result = await mskTopicConfigHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/risky-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("auto.create.topics.enable=true");
    expect(result.content).toContain("replication.factor=1");
    expect(result.content).toContain("min.insync.replicas=1");
    expect(result.content).toContain("retention.hours=6");
  });

  it("handles cluster with no custom configuration", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send
      .mockResolvedValueOnce({
        ClusterInfo: {
          ClusterName: "default-kafka",
          Provisioned: {
            CurrentBrokerSoftwareInfo: {},
          },
        },
      })
      .mockResolvedValueOnce({ Configurations: [] });

    const result = await mskTopicConfigHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/default-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("default Amazon MSK configuration");
  });
});
