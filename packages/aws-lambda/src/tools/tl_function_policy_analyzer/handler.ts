import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { FunctionPolicyAnalyzerParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  GetPolicyCommand,
  GetFunctionCommand,
} from "@aws-sdk/client-lambda";

export const functionPolicyAnalyzerHandler = async (
  rawParams: FunctionPolicyAnalyzerParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "function_name");
  const params = rawParams as unknown as FunctionPolicyAnalyzerParams;

  const fnName = params.function_name;
  const qualifier = params.qualifier;

  const [rPolicy, rFunc] = await Promise.allSettled([
    ctx.provider.lambda.send(new GetPolicyCommand({ FunctionName: fnName, Qualifier: qualifier })),
    ctx.provider.lambda.send(new GetFunctionCommand({ FunctionName: fnName })),
  ]);

  if (rPolicy.status === "rejected") {
    const err = rPolicy.reason as Error;
    if (err.name === "ResourceNotFoundException") {
      // No policy means no resource-based permissions
      const sections = [
        `## Policy for ${sanitizeForOutput(params.function_name)}`,
        "",
        "No resource-based policy found.",
        "This function can only be invoked by IAM roles/users with explicit lambda:InvokeFunction permission.",
      ];
      return {
        content: sections.join("\n"),
        hints: ["No resource-based policy — function is not accessible via resource policy. IAM policies may still grant access."],
      };
    }
    throw err;
  }

  const policyJson = rPolicy.value.Policy ?? "{}";
  let policy: { Statement?: Array<Record<string, unknown>> };
  try {
    policy = JSON.parse(policyJson) as { Statement?: Array<Record<string, unknown>> };
  } catch {
    return {
      content: `## Policy for ${sanitizeForOutput(params.function_name)}\n\nCould not parse policy JSON.`,
      hints: ["Policy document could not be parsed — check the raw policy in AWS Console."],
    };
  }

  const statements = policy.Statement ?? [];
  const funcName = rFunc.status === "fulfilled" ? sanitizeForOutput(rFunc.value.Configuration?.FunctionName ?? params.function_name) : sanitizeForOutput(params.function_name);

  const sections: string[] = [];
  sections.push(`## Policy for ${funcName}`);
  sections.push(`Statements: ${statements.length}`);
  sections.push("");

  // Parse statements
  const risks: Array<{ severity: string; description: string }> = [];

  if (statements.length > 0) {
    const headers = ["SID", "Effect", "Principal", "Action", "Condition"];
    const rows = statements.map(s => {
      const rawPrincipal = typeof s.Principal === "string" ? s.Principal :
        (s.Principal as Record<string, unknown>)?.Service ?? (s.Principal as Record<string, unknown>)?.AWS ?? JSON.stringify(s.Principal);
      const rawPrincipalStr = String(rawPrincipal);
      const principalStr = sanitizeForOutput(rawPrincipalStr);
      const rawAction = String(s.Action ?? "");
      const action = sanitizeForOutput(rawAction);
      const condition = s.Condition ? JSON.stringify(s.Condition).slice(0, 60) : "none";

      // Risk assessment — use raw values before sanitization
      if (rawPrincipalStr === "*" && !s.Condition) {
        risks.push({ severity: "CRITICAL", description: `Statement ${sanitizeForOutput(String(s.Sid ?? "?"))}: Principal=* with no conditions` });
      } else if (rawPrincipalStr === "*" && s.Condition) {
        risks.push({ severity: "HIGH", description: `Statement ${sanitizeForOutput(String(s.Sid ?? "?"))}: Principal=* (condition-gated)` });
      }
      if (rawAction.includes("*") || rawAction.includes("InvokeFunction")) {
        if (rawPrincipalStr !== "*") {
          risks.push({ severity: "MEDIUM", description: `Statement ${sanitizeForOutput(String(s.Sid ?? "?"))}: InvokeFunction granted to ${principalStr}` });
        }
      }

      return {
        SID: sanitizeForOutput(String(s.Sid ?? "unnamed")),
        Effect: sanitizeForOutput(String(s.Effect ?? "")),
        Principal: principalStr.slice(0, 50),
        Action: action,
        Condition: sanitizeForOutput(condition),
      };
    });

    sections.push(formatCSV(headers, rows));
  }

  // Risk summary
  if (risks.length > 0) {
    sections.push("");
    sections.push("## Risk Assessment");
    for (const r of risks) {
      sections.push(`  [${r.severity}] ${r.description}`);
    }
  } else {
    sections.push("");
    sections.push("## Risk Assessment");
    sections.push("No high-risk patterns detected in policy statements.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, statements.length, statements.length, 0);

  const hasCritical = risks.some(r => r.severity === "CRITICAL");
  const hints: string[] = [
    "Principal='*' without conditions grants access to anyone with the function ARN",
    "Use tl_lambda_security_posture for a broader security audit across all functions",
    ...(hasCritical ? ["CRITICAL: Policy contains Principal='*' without conditions — any AWS account can invoke this function"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
