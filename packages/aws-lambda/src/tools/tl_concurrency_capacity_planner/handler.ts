import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import type { ConcurrencyCapacityPlannerParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  GetAccountSettingsCommand,
  ListFunctionsCommand,
  GetFunctionConcurrencyCommand,
  ListProvisionedConcurrencyConfigsCommand,
} from "@aws-sdk/client-lambda";

export const concurrencyCapacityPlannerHandler = async (
  rawParams: ConcurrencyCapacityPlannerParams,
  ctx: ToolContext<LambdaProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ConcurrencyCapacityPlannerParams;
  const maxItems = params.limit ?? 50;

  const [rAccount, rFunctions] = await Promise.allSettled([
    ctx.provider.lambda.send(new GetAccountSettingsCommand({})),
    ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: maxItems })),
  ]);

  if (rAccount.status === "rejected") throw rAccount.reason as Error;
  const account = rAccount.value;
  const functions = rFunctions.status === "fulfilled" ? (rFunctions.value.Functions ?? []) : [];

  // Check concurrency per function (limit to first 20)
  const toCheck = functions.slice(0, 20);
  const concResults = await Promise.allSettled(
    toCheck.map(f => ctx.provider.lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: f.FunctionName! }))),
  );
  const provResults = await Promise.allSettled(
    toCheck.map(f => ctx.provider.lambda.send(new ListProvisionedConcurrencyConfigsCommand({ FunctionName: f.FunctionName!, MaxItems: 5 }))),
  );

  const sections: string[] = [];
  const totalLimit = account.AccountLimit?.ConcurrentExecutions ?? 0;
  const unreserved = account.AccountLimit?.UnreservedConcurrentExecutions ?? 0;

  sections.push("## Account Concurrency Limits");
  sections.push(`Total Concurrent Executions: ${totalLimit}`);
  sections.push(`Unreserved Concurrent Executions: ${unreserved}`);
  sections.push("");

  // Reserved concurrency table
  const reservedRows: Array<{ Function: string; Reserved: string }> = [];
  let totalReserved = 0;
  for (let i = 0; i < toCheck.length; i++) {
    const cr = concResults[i];
    if (cr?.status === "fulfilled" && cr.value.ReservedConcurrentExecutions !== undefined) {
      const r = cr.value.ReservedConcurrentExecutions;
      totalReserved += r;
      reservedRows.push({
        Function: sanitizeForOutput(toCheck[i]!.FunctionName ?? ""),
        Reserved: String(r),
      });
    }
  }

  sections.push("## Reserved Concurrency");
  if (reservedRows.length > 0) {
    sections.push(formatCSV(["Function", "Reserved"], reservedRows));
  } else {
    sections.push("No functions have reserved concurrency configured.");
  }
  sections.push("");

  // Provisioned concurrency table
  const provRows: Array<{ Function: string; Qualifier: string; Requested: string; Available: string; Allocated: string; Status: string }> = [];
  let totalProvisioned = 0;
  for (let i = 0; i < toCheck.length; i++) {
    const pr = provResults[i];
    if (pr?.status === "fulfilled") {
      for (const pc of pr.value.ProvisionedConcurrencyConfigs ?? []) {
        const req = pc.RequestedProvisionedConcurrentExecutions ?? 0;
        totalProvisioned += req;
        const qual = pc.FunctionArn?.split(":").pop() ?? "";
        provRows.push({
          Function: sanitizeForOutput(toCheck[i]!.FunctionName ?? ""),
          Qualifier: sanitizeForOutput(qual),
          Requested: String(req),
          Available: String(pc.AvailableProvisionedConcurrentExecutions ?? 0),
          Allocated: String(pc.AllocatedProvisionedConcurrentExecutions ?? 0),
          Status: sanitizeForOutput(pc.Status ?? "unknown"),
        });
      }
    }
  }

  sections.push("## Provisioned Concurrency");
  if (provRows.length > 0) {
    sections.push(formatCSV(["Function", "Qualifier", "Requested", "Available", "Allocated", "Status"], provRows));
  } else {
    sections.push("No provisioned concurrency configured.");
  }
  sections.push("");

  // Budget summary
  sections.push("## Budget Summary");
  sections.push(`Total Limit: ${totalLimit}`);
  sections.push(`Total Reserved: ${totalReserved}`);
  sections.push(`Total Provisioned: ${totalProvisioned}`);
  sections.push(`Unreserved Pool: ${unreserved}`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, functions.length, toCheck.length, 0);

  const hints: string[] = [
    "Unreserved pool is shared by all functions without reserved concurrency",
    "Default concurrent execution limit is 1000 per region — request increase via AWS Support",
    ...(unreserved < 100 ? ["WARNING: Unreserved concurrency pool < 100 — throttling risk for non-reserved functions"] : []),
    ...(totalReserved > totalLimit * 0.8 ? ["WARNING: >80% of concurrency budget is reserved — limited headroom for other functions"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
