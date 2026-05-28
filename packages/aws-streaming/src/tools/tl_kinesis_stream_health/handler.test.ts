import { describe, it, expect, vi, afterEach } from "vitest";
import { kinesisStreamHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kinesis", () => ({
  KinesisClient: vi.fn(function() {}),
  ListStreamsCommand: vi.fn(function() {}),
  DescribeStreamSummaryCommand: vi.fn(function() {}),
  ListStreamConsumersCommand: vi.fn(function() {}),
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

describe("kinesisStreamHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed health for a specific stream", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        StreamDescriptionSummary: {
          StreamName: "my-stream",
          StreamStatus: "ACTIVE",
          OpenShardCount: 4,
          RetentionPeriodHours: 48,
          EncryptionType: "KMS",
          StreamModeDetails: { StreamMode: "ON_DEMAND" },
          StreamARN: "arn:aws:kinesis:us-east-1:123:stream/my-stream",
          StreamCreationTimestamp: new Date("2026-01-01"),
          ConsumerCount: 2,
          EnhancedMonitoring: [{ ShardLevelMetrics: ["IncomingBytes", "OutgoingBytes"] }],
        },
      })
      .mockResolvedValueOnce({ Consumers: [] });

    const result = await kinesisStreamHealthHandler({ stream_name: "my-stream" }, ctx);

    expect(result.content).toContain("my-stream");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("4");
    expect(result.content).toContain("48h");
    expect(result.content).toContain("KMS");
    expect(result.content).toContain("GOOD");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("lists all streams when no stream_name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send.mockResolvedValueOnce({
      StreamSummaries: [
        { StreamName: "stream-a", StreamStatus: "ACTIVE", StreamModeDetails: { StreamMode: "ON_DEMAND" } },
        { StreamName: "stream-b", StreamStatus: "ACTIVE", StreamModeDetails: { StreamMode: "PROVISIONED" } },
      ],
      StreamNames: [],
    });

    const result = await kinesisStreamHealthHandler({}, ctx);

    expect(result.content).toContain("stream-a");
    expect(result.content).toContain("stream-b");
    expect(result.content).toContain("2");
  });

  it("throws noDataError when stream not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Stream not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.kinesis.send.mockRejectedValueOnce(err);

    await expect(kinesisStreamHealthHandler({ stream_name: "missing" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("throws noDataError when no streams exist", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send.mockResolvedValueOnce({ StreamSummaries: [], StreamNames: [] });

    await expect(kinesisStreamHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("flags health risks for unencrypted stream with minimal retention", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        StreamDescriptionSummary: {
          StreamName: "risky-stream",
          StreamStatus: "ACTIVE",
          OpenShardCount: 2,
          RetentionPeriodHours: 24,
          EncryptionType: "NONE",
          StreamModeDetails: { StreamMode: "PROVISIONED" },
          StreamARN: "arn:aws:kinesis:us-east-1:123:stream/risky-stream",
          StreamCreationTimestamp: new Date("2026-01-01"),
          ConsumerCount: 0,
          EnhancedMonitoring: [],
        },
      })
      .mockResolvedValueOnce({ Consumers: [] });

    const result = await kinesisStreamHealthHandler({ stream_name: "risky-stream" }, ctx);

    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("NONE");
    expect(result.hints).toContain("SECURITY: Enable server-side encryption with KMS");
  });
});
