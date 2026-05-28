import { describe, it, expect, vi, afterEach } from "vitest";
import { kinesisShardUtilizationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-kinesis", () => ({
  KinesisClient: vi.fn(function() {}),
  DescribeStreamSummaryCommand: vi.fn(function() {}),
  ListShardsCommand: vi.fn(function() {}),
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

describe("kinesisShardUtilizationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns shard utilization for a provisioned stream", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        StreamDescriptionSummary: {
          StreamName: "my-stream",
          StreamModeDetails: { StreamMode: "PROVISIONED" },
          OpenShardCount: 4,
        },
      })
      .mockResolvedValueOnce({
        Shards: [
          { ShardId: "shardId-000000000000", HashKeyRange: { StartingHashKey: "0", EndingHashKey: "85070591730234615865843651857942052863" }, SequenceNumberRange: { StartingSequenceNumber: "1" } },
          { ShardId: "shardId-000000000001", HashKeyRange: { StartingHashKey: "85070591730234615865843651857942052864", EndingHashKey: "170141183460469231731687303715884105727" }, SequenceNumberRange: { StartingSequenceNumber: "1" } },
          { ShardId: "shardId-000000000002", HashKeyRange: { StartingHashKey: "170141183460469231731687303715884105728", EndingHashKey: "255211775190703847597530955573826158591" }, SequenceNumberRange: { StartingSequenceNumber: "1" } },
          { ShardId: "shardId-000000000003", HashKeyRange: { StartingHashKey: "255211775190703847597530955573826158592", EndingHashKey: "340282366920938463463374607431768211455" }, SequenceNumberRange: { StartingSequenceNumber: "1" } },
        ],
      });

    const result = await kinesisShardUtilizationHandler({ stream_name: "my-stream" }, ctx);

    expect(result.content).toContain("my-stream");
    expect(result.content).toContain("4");
    expect(result.content).toContain("shardId-000000000000");
    expect(result.content).toContain("PROVISIONED");
    expect(result.content).toContain("4MB/s write");
  });

  it("throws on missing stream_name", async () => {
    const ctx = makeCtx();
    await expect(kinesisShardUtilizationHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when stream not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Stream not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.kinesis.send.mockRejectedValueOnce(err);

    await expect(kinesisShardUtilizationHandler({ stream_name: "no-such" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("warns about single shard provisioned stream", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        StreamDescriptionSummary: {
          StreamName: "tiny-stream",
          StreamModeDetails: { StreamMode: "PROVISIONED" },
          OpenShardCount: 1,
        },
      })
      .mockResolvedValueOnce({
        Shards: [
          { ShardId: "shardId-000000000000", HashKeyRange: { StartingHashKey: "0", EndingHashKey: "340282366920938463463374607431768211455" }, SequenceNumberRange: { StartingSequenceNumber: "1" } },
        ],
      });

    const result = await kinesisShardUtilizationHandler({ stream_name: "tiny-stream" }, ctx);

    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("1 open shard");
  });

  it("detects closed shards from resharding", async () => {
    const ctx = makeCtx();
    ctx.provider.kinesis.send
      .mockResolvedValueOnce({
        StreamDescriptionSummary: {
          StreamName: "resharded",
          StreamModeDetails: { StreamMode: "PROVISIONED" },
          OpenShardCount: 2,
        },
      })
      .mockResolvedValueOnce({
        Shards: [
          { ShardId: "shardId-000000000000", HashKeyRange: { StartingHashKey: "0", EndingHashKey: "170141183460469231731687303715884105727" }, SequenceNumberRange: { StartingSequenceNumber: "1", EndingSequenceNumber: "999" } },
          { ShardId: "shardId-000000000001", HashKeyRange: { StartingHashKey: "170141183460469231731687303715884105728", EndingHashKey: "340282366920938463463374607431768211455" }, SequenceNumberRange: { StartingSequenceNumber: "1", EndingSequenceNumber: "999" } },
          { ShardId: "shardId-000000000002", HashKeyRange: { StartingHashKey: "0", EndingHashKey: "170141183460469231731687303715884105727" }, SequenceNumberRange: { StartingSequenceNumber: "1000" }, ParentShardId: "shardId-000000000000" },
          { ShardId: "shardId-000000000003", HashKeyRange: { StartingHashKey: "170141183460469231731687303715884105728", EndingHashKey: "340282366920938463463374607431768211455" }, SequenceNumberRange: { StartingSequenceNumber: "1000" }, ParentShardId: "shardId-000000000001" },
        ],
      });

    const result = await kinesisShardUtilizationHandler({ stream_name: "resharded" }, ctx);

    expect(result.content).toContain("Closed Shards (2)");
    expect(result.content).toContain("closed (merged or split)");
  });
});
