import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { EventRuleCoverageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListRulesCommand, ListTargetsByRuleCommand } from "@aws-sdk/client-eventbridge";

export const eventRuleCoverageHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as EventRuleCoverageParams;
  const busName = params.event_bus_name ?? "default";

  const rulesResp = await ctx.provider.eventbridge.send(new ListRulesCommand({ EventBusName: busName }));
  const rules = rulesResp.Rules ?? [];

  const sections: string[] = [];
  sections.push(`## Event Rule Coverage (${rules.length} rules on "${busName}")`);

  let withTargets = 0;
  let withoutTargets = 0;

  for (const rule of rules) {
    const name = sanitizeForOutput(rule.Name ?? "");
    const state = sanitizeForOutput(rule.State ?? "");
    const targetsResp = await ctx.provider.eventbridge.send(
      new ListTargetsByRuleCommand({ Rule: rule.Name!, EventBusName: busName }),
    );
    const targets = targetsResp.Targets ?? [];
    if (targets.length > 0) {
      withTargets++;
      sections.push(`  ${name} (${state}): ${targets.length} targets`);
    } else {
      withoutTargets++;
      sections.push(`  ${name} (${state}): NO TARGETS`);
    }
  }

  sections.push(`\nSummary: ${withTargets} with targets, ${withoutTargets} without targets`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_eventbridge_bus_overview for bus-level overview"], pagination };
};
