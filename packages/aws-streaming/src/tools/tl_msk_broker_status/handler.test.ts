import { describe, it, expect, vi, afterEach } from "vitest";
import { mskBrokerStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kafka", () => ({
  KafkaClient: vi.fn(function() {}),
  ListNodesCommand: vi.fn(function() {}),
  GetBootstrapBrokersCommand: vi.fn(function() {}),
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

describe("mskBrokerStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns broker details with bootstrap strings", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send
      .mockResolvedValueOnce({
        NodeInfoList: [
          {
            NodeType: "BROKER",
            BrokerNodeInfo: {
              BrokerId: 1,
              ClientSubnet: "subnet-aaa",
              ClientVpcIpAddress: "10.0.1.5",
              Endpoints: ["b-1.kafka.us-east-1.amazonaws.com:9094"],
            },
          },
          {
            NodeType: "BROKER",
            BrokerNodeInfo: {
              BrokerId: 2,
              ClientSubnet: "subnet-bbb",
              ClientVpcIpAddress: "10.0.2.5",
              Endpoints: ["b-2.kafka.us-east-1.amazonaws.com:9094"],
            },
          },
          {
            NodeType: "BROKER",
            BrokerNodeInfo: {
              BrokerId: 3,
              ClientSubnet: "subnet-ccc",
              ClientVpcIpAddress: "10.0.3.5",
              Endpoints: ["b-3.kafka.us-east-1.amazonaws.com:9094"],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        BootstrapBrokerStringTls: "b-1.kafka:9094,b-2.kafka:9094,b-3.kafka:9094",
        BootstrapBrokerStringSaslIam: "b-1.kafka:9098,b-2.kafka:9098,b-3.kafka:9098",
      });

    const result = await mskBrokerStatusHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/prod-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("Broker 1");
    expect(result.content).toContain("Broker 2");
    expect(result.content).toContain("Broker 3");
    expect(result.content).toContain("TLS:");
    expect(result.content).toContain("3 AZs");
  });

  it("throws on missing cluster_arn", async () => {
    const ctx = makeCtx();
    await expect(mskBrokerStatusHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no nodes", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send
      .mockResolvedValueOnce({ NodeInfoList: [] })
      .mockResolvedValueOnce({});

    await expect(
      mskBrokerStatusHandler(
        { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/prod-kafka/abc" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("warns when brokers in single AZ", async () => {
    const ctx = makeCtx();
    ctx.provider.kafka.send
      .mockResolvedValueOnce({
        NodeInfoList: [
          {
            NodeType: "BROKER",
            BrokerNodeInfo: { BrokerId: 1, ClientSubnet: "subnet-aaa", ClientVpcIpAddress: "10.0.1.5", Endpoints: [] },
          },
          {
            NodeType: "BROKER",
            BrokerNodeInfo: { BrokerId: 2, ClientSubnet: "subnet-aaa", ClientVpcIpAddress: "10.0.1.6", Endpoints: [] },
          },
        ],
      })
      .mockResolvedValueOnce({});

    const result = await mskBrokerStatusHandler(
      { cluster_arn: "arn:aws:kafka:us-east-1:123:cluster/dev-kafka/abc" },
      ctx,
    );

    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("fewer than 2 AZs");
  });
});
