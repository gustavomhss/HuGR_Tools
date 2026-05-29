import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { CodeSigningComplianceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListCodeSigningConfigsCommand,
  GetCodeSigningConfigCommand,
  ListFunctionsByCodeSigningConfigCommand,
} from "@aws-sdk/client-lambda";

export const codeSigningComplianceHandler = async (
  rawParams: CodeSigningComplianceParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CodeSigningComplianceParams;
  const maxItems = params.limit ?? 50;

  const response = await ctx.provider.lambda.send(new ListCodeSigningConfigsCommand({ MaxItems: maxItems }));
  const configs = response.CodeSigningConfigs ?? [];

  const sections: string[] = [];
  sections.push("## Code Signing Compliance");
  sections.push("");

  if (configs.length === 0) {
    sections.push("No code signing configurations found in this account/region.");
    sections.push("All functions accept unsigned deployment packages.");

    const content = sections.join("\n");
    const budget = getTokenBudget("concise");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 0, 0, 0);
    return {
      content: trimmed,
      hints: [
        "No code signing configs exist — all functions accept unsigned code",
        "Create a code signing configuration to enforce deployment package verification",
      ],
      pagination,
    };
  }

  // Get details and functions for each config
  const detailResults = await Promise.allSettled(
    configs.map(async c => {
      const arn = c.CodeSigningConfigArn!;
      const [detail, funcs] = await Promise.allSettled([
        ctx.provider.lambda.send(new GetCodeSigningConfigCommand({ CodeSigningConfigArn: arn })),
        ctx.provider.lambda.send(new ListFunctionsByCodeSigningConfigCommand({ CodeSigningConfigArn: arn, MaxItems: 50 })),
      ]);
      return { arn, detail, funcs };
    }),
  );

  const headers = ["ID", "Description", "Enforcement", "Publishers", "Functions"];
  const rows: Record<string, string>[] = [];
  let enforceCount = 0;
  let warnCount = 0;

  for (const dr of detailResults) {
    if (dr.status !== "fulfilled") continue;
    const { arn, detail, funcs } = dr.value;

    const cfg = detail.status === "fulfilled" ? detail.value.CodeSigningConfig : null;
    const funcArns = funcs.status === "fulfilled" ? (funcs.value.FunctionArns ?? []) : [];

    const enforcement = cfg?.CodeSigningPolicies?.UntrustedArtifactOnDeployment ?? "unknown";
    if (enforcement === "Enforce") enforceCount++;
    else warnCount++;

    const publishers = cfg?.AllowedPublishers?.SigningProfileVersionArns ?? [];

    rows.push({
      ID: sanitizeForOutput(cfg?.CodeSigningConfigId ?? arn.split(":").pop() ?? ""),
      Description: sanitizeForOutput(cfg?.Description ?? "").slice(0, 40),
      Enforcement: sanitizeForOutput(enforcement),
      Publishers: String(publishers.length),
      Functions: String(funcArns.length),
    });
  }

  sections.push(`Configs: ${configs.length} | Enforce: ${enforceCount} | Warn: ${warnCount}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, configs.length, rows.length, 0);

  const hints: string[] = [
    "UntrustedArtifactOnDeployment=Enforce blocks unsigned deployments; Warn only logs",
    "Use tl_lambda_security_posture for a broader security audit across all functions",
    ...(warnCount > 0 ? [`${warnCount} config(s) use Warn mode — unsigned code will not be blocked`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
