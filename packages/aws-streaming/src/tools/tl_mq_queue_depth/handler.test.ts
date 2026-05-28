import { describe, it, expect, vi, afterEach } from "vitest";
import { mqQueueDepthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-mq", () => ({
  MqClient: vi.fn(function() {}),
  DescribeBrokerCommand: vi.fn(function() {}),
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

describe("mqQueueDepthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns queue depth info for ActiveMQ broker", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerName: "prod-activemq",
      BrokerState: "RUNNING",
      EngineType: "ACTIVEMQ",
      HostInstanceType: "mq.m5.large",
      BrokerInstances: [
        {
          IpAddress: "10.0.1.5",
          Endpoints: [
            "ssl://b-1.mq.us-east-1.amazonaws.com:61617",
            "https://b-1.mq.us-east-1.amazonaws.com:8162",
          ],
        },
      ],
      Users: [{ Username: "admin" }, { Username: "app-producer" }],
      Configurations: { Current: { Revision: 2 } },
      Logs: { General: true, Audit: true, GeneralLogGroup: "/aws/amazonmq/broker/general", AuditLogGroup: "/aws/amazonmq/broker/audit" },
    });

    const result = await mqQueueDepthHandler({ broker_id: "broker-123" }, ctx);

    expect(result.content).toContain("prod-activemq");
    expect(result.content).toContain("ACTIVEMQ");
    expect(result.content).toContain("RUNNING");
    expect(result.content).toContain("ActiveMQ Web Console");
    expect(result.content).toContain("CloudWatch");
    expect(result.content).toContain("admin");
    expect(result.content).toContain("General: ENABLED");
  });

  it("returns queue depth info for RabbitMQ broker", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerName: "prod-rabbit",
      BrokerState: "RUNNING",
      EngineType: "RABBITMQ",
      HostInstanceType: "mq.m5.large",
      BrokerInstances: [
        {
          IpAddress: "10.0.1.6",
          Endpoints: [
            "amqps://b-1.mq.us-east-1.amazonaws.com:5671",
            "https://b-1.mq.us-east-1.amazonaws.com:443",
          ],
        },
      ],
      Users: [{ Username: "admin" }],
      Logs: { General: true, Audit: false },
    });

    const result = await mqQueueDepthHandler({ broker_id: "broker-456" }, ctx);

    expect(result.content).toContain("RABBITMQ");
    expect(result.content).toContain("RabbitMQ Management");
    expect(result.content).toContain("/api/queues");
    expect(result.content).toContain("Audit logging is disabled");
  });

  it("throws on missing broker_id", async () => {
    const ctx = makeCtx();
    await expect(mqQueueDepthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when broker not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Broker not found");
    err.name = "NotFoundException";
    ctx.provider.mq.send.mockRejectedValueOnce(err);

    await expect(mqQueueDepthHandler({ broker_id: "no-such" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("flags risks for non-running broker with no users and no logging", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerName: "broken-broker",
      BrokerState: "REBOOT_IN_PROGRESS",
      EngineType: "ACTIVEMQ",
      HostInstanceType: "mq.t3.micro",
      BrokerInstances: [],
      Users: [],
      Logs: { General: false, Audit: false },
    });

    const result = await mqQueueDepthHandler({ broker_id: "broker-broken" }, ctx);

    expect(result.content).toContain("REBOOT_IN_PROGRESS");
    expect(result.content).toContain("No users configured");
    expect(result.content).toContain("General logging is disabled");
  });
});
