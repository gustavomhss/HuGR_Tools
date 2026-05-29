import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketNotificationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketNotificationConfigurationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketNotificationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns notification config", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      LambdaFunctionConfigurations: [
        { LambdaFunctionArn: "arn:aws:lambda:us-east-1:123:function:processor", Events: ["s3:ObjectCreated:*"] },
      ],
      QueueConfigurations: [],
      TopicConfigurations: [],
    });

    const result = await bucketNotificationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Lambda: 1");
    expect(result.content).toContain("processor");
  });

  it("returns empty when no notifications", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      LambdaFunctionConfigurations: [],
      QueueConfigurations: [],
      TopicConfigurations: [],
    });

    const result = await bucketNotificationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No event notifications");
  });
});
