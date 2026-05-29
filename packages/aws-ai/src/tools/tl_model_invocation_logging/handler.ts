import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { ModelInvocationLoggingParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetModelInvocationLoggingConfigurationCommand } from "@aws-sdk/client-bedrock";

export const modelInvocationLoggingHandler = async (_rawParams: ModelInvocationLoggingParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const response = await ctx.provider.bedrock.send(new GetModelInvocationLoggingConfigurationCommand({}));
  const config = response.loggingConfig;

  const sections: string[] = [];
  sections.push("## Model Invocation Logging Configuration");
  sections.push("");

  if (!config) {
    sections.push("Logging is NOT configured.");
    sections.push("");
    sections.push("Recommendation: Enable invocation logging for auditability and cost tracking.");
  } else {
    sections.push(`Text Data Delivery: ${config.textDataDeliveryEnabled ? "ENABLED" : "DISABLED"}`);
    sections.push(`Image Data Delivery: ${config.imageDataDeliveryEnabled ? "ENABLED" : "DISABLED"}`);
    sections.push(`Embedding Data Delivery: ${config.embeddingDataDeliveryEnabled ? "ENABLED" : "DISABLED"}`);
    sections.push("");

    if (config.cloudWatchConfig) {
      sections.push("### CloudWatch Config");
      sections.push(`  Log Group: ${sanitizeForOutput(config.cloudWatchConfig.logGroupName ?? "N/A")}`);
      sections.push(`  Role ARN: ${sanitizeForOutput(config.cloudWatchConfig.roleArn ?? "N/A")}`);
    }

    if (config.s3Config) {
      sections.push("### S3 Config");
      sections.push(`  Bucket: ${sanitizeForOutput(config.s3Config.bucketName ?? "N/A")}`);
      sections.push(`  Key Prefix: ${sanitizeForOutput(config.s3Config.keyPrefix ?? "N/A")}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return {
    content: trimmed,
    hints: [
      "Enable logging to track model usage and costs",
      "Use tl_guardrail_audit to check guardrails for content filtering",
    ],
    pagination,
  };
};
