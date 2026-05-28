import { describe, it, expect, vi, afterEach } from "vitest";
import { modelInvocationLoggingHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  GetModelInvocationLoggingConfigurationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { aws: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("modelInvocationLoggingHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns logging config when enabled", async () => {
    const ctx = makeCtx();
    ctx.aws.bedrock.send.mockResolvedValueOnce({
      loggingConfig: {
        textDataDeliveryEnabled: true,
        imageDataDeliveryEnabled: false,
        embeddingDataDeliveryEnabled: true,
        cloudWatchConfig: { logGroupName: "/aws/bedrock/invocations", roleArn: "arn:aws:iam::123:role/bedrock-logging" },
        s3Config: { bucketName: "my-bedrock-logs", keyPrefix: "invocations/" },
      },
    });
    const result = await modelInvocationLoggingHandler({}, ctx);
    expect(result.content).toContain("Model Invocation Logging");
    expect(result.content).toContain("ENABLED");
    expect(result.content).toContain("my-bedrock-logs");
  });

  it("reports when logging not configured", async () => {
    const ctx = makeCtx();
    ctx.aws.bedrock.send.mockResolvedValueOnce({ loggingConfig: null });
    const result = await modelInvocationLoggingHandler({}, ctx);
    expect(result.content).toContain("NOT configured");
  });
});
