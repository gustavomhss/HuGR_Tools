import { describe, it, expect, vi, afterEach } from "vitest";
import { mqBrokerHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-mq", () => ({
  MqClient: vi.fn(function() {}),
  ListBrokersCommand: vi.fn(function() {}),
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

describe("mqBrokerHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed health for a specific broker", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerName: "prod-broker",
      BrokerState: "RUNNING",
      EngineType: "ACTIVEMQ",
      EngineVersion: "5.17.6",
      DeploymentMode: "ACTIVE_STANDBY_MULTI_AZ",
      HostInstanceType: "mq.m5.large",
      PubliclyAccessible: false,
      AutoMinorVersionUpgrade: true,
      StorageType: "EFS",
      BrokerInstances: [
        {
          IpAddress: "10.0.1.5",
          Endpoints: ["ssl://b-1.mq.us-east-1.amazonaws.com:61617"],
        },
      ],
      Users: [{ Username: "admin" }],
      MaintenanceWindowStartTime: { DayOfWeek: "SUNDAY", TimeOfDay: "04:00", TimeZone: "UTC" },
      Configurations: { Current: { Revision: 3 } },
    });

    const result = await mqBrokerHealthHandler({ broker_id: "broker-123" }, ctx);

    expect(result.content).toContain("prod-broker");
    expect(result.content).toContain("RUNNING");
    expect(result.content).toContain("ACTIVEMQ");
    expect(result.content).toContain("5.17.6");
    expect(result.content).toContain("GOOD");
    expect(result.hints).toContain("Use tl_mq_queue_depth to check queue depths and message counts");
  });

  it("lists all brokers when no broker_id provided", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerSummaries: [
        { BrokerName: "prod-broker", BrokerState: "RUNNING", EngineType: "ACTIVEMQ", DeploymentMode: "ACTIVE_STANDBY_MULTI_AZ" },
        { BrokerName: "dev-rabbit", BrokerState: "RUNNING", EngineType: "RABBITMQ", DeploymentMode: "SINGLE_INSTANCE" },
      ],
    });

    const result = await mqBrokerHealthHandler({}, ctx);

    expect(result.content).toContain("prod-broker");
    expect(result.content).toContain("dev-rabbit");
    expect(result.content).toContain("2");
  });

  it("throws noDataError when no brokers exist", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({ BrokerSummaries: [] });

    await expect(mqBrokerHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("flags security risks for publicly accessible single instance", async () => {
    const ctx = makeCtx();
    ctx.provider.mq.send.mockResolvedValueOnce({
      BrokerName: "bad-broker",
      BrokerState: "RUNNING",
      EngineType: "RABBITMQ",
      EngineVersion: "3.11.20",
      DeploymentMode: "SINGLE_INSTANCE",
      HostInstanceType: "mq.t3.micro",
      PubliclyAccessible: true,
      AutoMinorVersionUpgrade: false,
      StorageType: "EBS",
      BrokerInstances: [],
      Users: [],
    });

    const result = await mqBrokerHealthHandler({ broker_id: "broker-bad" }, ctx);

    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("publicly accessible");
    expect(result.content).toContain("Single instance");
    expect(result.content).toContain("Auto minor version upgrade is disabled");
  });

  it("throws noDataError when broker not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Broker not found");
    err.name = "NotFoundException";
    ctx.provider.mq.send.mockRejectedValueOnce(err);

    await expect(mqBrokerHealthHandler({ broker_id: "no-such" }, ctx))
      .rejects.toThrow("No data found");
  });
});
