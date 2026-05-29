import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketNotificationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketNotificationConfigurationCommand } from "@aws-sdk/client-s3";

export const bucketNotificationHandler = async (
  params: BucketNotificationParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(
    new GetBucketNotificationConfigurationCommand({ Bucket: params.bucket }),
  );

  const lambdas = response.LambdaFunctionConfigurations ?? [];
  const queues = response.QueueConfigurations ?? [];
  const topics = response.TopicConfigurations ?? [];
  const eventBridge = response.EventBridgeConfiguration ? 1 : 0;

  const totalConfigs = lambdas.length + queues.length + topics.length + eventBridge;

  if (totalConfigs === 0) {
    return {
      content: `## Bucket Notifications\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo event notifications configured.`,
      hints: [
        "Event notifications can trigger Lambda functions, SQS queues, or SNS topics on S3 events",
        "EventBridge integration provides more flexible routing and filtering",
      ],
    };
  }

  const sections: string[] = [];
  sections.push(`## Bucket Notifications`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Lambda: ${lambdas.length}, SQS: ${queues.length}, SNS: ${topics.length}, EventBridge: ${eventBridge ? "yes" : "no"}`);
  sections.push("");

  const headers = ["Type", "Target", "Events", "Prefix"];
  const rows: Record<string, string>[] = [];

  for (const l of lambdas) {
    rows.push({
      Type: "Lambda",
      Target: sanitizeForOutput(l.LambdaFunctionArn ?? "").slice(0, 60),
      Events: sanitizeForOutput((l.Events ?? []).join(", ")).slice(0, 40),
      Prefix: sanitizeForOutput(l.Filter?.Key?.FilterRules?.find(r => r.Name === "prefix")?.Value ?? "*"),
    });
  }
  for (const q of queues) {
    rows.push({
      Type: "SQS",
      Target: sanitizeForOutput(q.QueueArn ?? "").slice(0, 60),
      Events: sanitizeForOutput((q.Events ?? []).join(", ")).slice(0, 40),
      Prefix: sanitizeForOutput(q.Filter?.Key?.FilterRules?.find(r => r.Name === "prefix")?.Value ?? "*"),
    });
  }
  for (const t of topics) {
    rows.push({
      Type: "SNS",
      Target: sanitizeForOutput(t.TopicArn ?? "").slice(0, 60),
      Events: sanitizeForOutput((t.Events ?? []).join(", ")).slice(0, 40),
      Prefix: sanitizeForOutput(t.Filter?.Key?.FilterRules?.find(r => r.Name === "prefix")?.Value ?? "*"),
    });
  }

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalConfigs, rows.length, 0);

  const hints: string[] = [
    "Verify target Lambda/SQS/SNS resources exist and have correct permissions",
    "Use EventBridge for advanced filtering and multi-target routing",
  ];

  return { content: trimmed, hints, pagination };
};
