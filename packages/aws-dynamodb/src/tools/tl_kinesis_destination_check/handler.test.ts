import { describe, it, expect, vi, afterEach } from "vitest";
import { kinesisDestinationCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  DescribeKinesisStreamingDestinationCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("kinesisDestinationCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("shows Kinesis destinations when configured", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ Table: { TableName: "events" } })
      .mockResolvedValueOnce({
        KinesisDataStreamDestinations: [{
          StreamArn: "arn:aws:kinesis:us-east-1:123:stream/events-stream",
          DestinationStatus: "ACTIVE",
        }],
      });

    const result = await kinesisDestinationCheckHandler({ table_name: "events" }, ctx);

    expect(result.content).toContain("events-stream");
    expect(result.content).toContain("ACTIVE");
  });

  it("reports when no destinations configured", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ Table: { TableName: "users" } })
      .mockResolvedValueOnce({ KinesisDataStreamDestinations: [] });

    const result = await kinesisDestinationCheckHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("No Kinesis");
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(kinesisDestinationCheckHandler({}, ctx)).rejects.toThrow();
  });
});
