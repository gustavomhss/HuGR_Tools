import { describe, it, expect, vi, afterEach } from "vitest";
import { kinesisConsumerStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kinesis", () => ({
  KinesisClient: vi.fn(function() {}),
  ListStreamConsumersCommand: vi.fn(function() {}),
  DescribeStreamConsumerCommand: vi.fn(function() {}),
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

describe("kinesisConsumerStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns consumer status for a stream", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        Consumers: [
          {
            ConsumerName: "analytics-consumer",
            ConsumerARN: "arn:aws:kinesis:us-east-1:123:stream/my-stream/consumer/analytics-consumer:1",
            ConsumerStatus: "ACTIVE",
            ConsumerCreationTimestamp: new Date("2026-01-01"),
          },
          {
            ConsumerName: "backup-consumer",
            ConsumerARN: "arn:aws:kinesis:us-east-1:123:stream/my-stream/consumer/backup-consumer:1",
            ConsumerStatus: "ACTIVE",
            ConsumerCreationTimestamp: new Date("2026-01-15"),
          },
        ],
      })
      .mockResolvedValueOnce({ ConsumerDescription: { ConsumerStatus: "ACTIVE" } })
      .mockResolvedValueOnce({ ConsumerDescription: { ConsumerStatus: "ACTIVE" } });

    const result = await kinesisConsumerStatusHandler(
      { stream_arn: "arn:aws:kinesis:us-east-1:123:stream/my-stream" },
      ctx,
    );

    expect(result.content).toContain("analytics-consumer");
    expect(result.content).toContain("backup-consumer");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("2");
  });

  it("throws on missing stream_arn", async () => {
    const ctx = makeCtx();
    await expect(kinesisConsumerStatusHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no consumers", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send.mockResolvedValueOnce({ Consumers: [] });

    await expect(
      kinesisConsumerStatusHandler(
        { stream_arn: "arn:aws:kinesis:us-east-1:123:stream/my-stream" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("flags non-active consumers", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        Consumers: [
          {
            ConsumerName: "creating-consumer",
            ConsumerARN: "arn:aws:kinesis:us-east-1:123:stream/my-stream/consumer/creating-consumer:1",
            ConsumerStatus: "CREATING",
            ConsumerCreationTimestamp: new Date("2026-01-01"),
          },
        ],
      })
      .mockResolvedValueOnce({ ConsumerDescription: { ConsumerStatus: "CREATING" } });

    const result = await kinesisConsumerStatusHandler(
      { stream_arn: "arn:aws:kinesis:us-east-1:123:stream/my-stream" },
      ctx,
    );

    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("CREATING");
    expect(result.content).toContain("NOT active");
  });
});
