import type { ToolHandler } from "../../server.js";
import type { SfnStateMachineInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListStateMachinesCommand } from "@aws-sdk/client-sfn";

export const sfnStateMachineInventoryHandler: ToolHandler = async (rawParams, ctx) => {
  const params = rawParams as unknown as SfnStateMachineInventoryParams;
  const resp = await ctx.sfn.send(new ListStateMachinesCommand({ maxResults: params.max_results ?? 50 }));
  const machines = resp.stateMachines ?? [];
  if (machines.length === 0) throw noDataError("state machines", "this account/region");

  const sections: string[] = [];
  sections.push(`## Step Functions Inventory (${machines.length})`);
  for (const sm of machines) {
    const name = sanitizeForOutput(sm.name ?? "");
    const type = sanitizeForOutput(sm.type ?? "STANDARD");
    sections.push(`  ${name}: ${type}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_sfn_execution_timeline for execution history"], pagination };
};
