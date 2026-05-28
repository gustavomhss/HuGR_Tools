import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { EventbridgeBusOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListEventBusesCommand, ListRulesCommand } from "@aws-sdk/client-eventbridge";

export const eventbridgeBusOverviewHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as EventbridgeBusOverviewParams;
  const busResp = await ctx.provider.eventbridge.send(new ListEventBusesCommand({}));
  const buses = busResp.EventBuses ?? [];
  if (buses.length === 0) throw noDataError("event buses", "this account/region");

  const sections: string[] = [];
  sections.push(`## EventBridge Bus Overview (${buses.length})`);
  for (const bus of buses.slice(0, params.max_buses ?? 20)) {
    const name = sanitizeForOutput(bus.Name ?? "");
    const rulesResp = await ctx.provider.eventbridge.send(new ListRulesCommand({ EventBusName: bus.Name }));
    const rules = rulesResp.Rules ?? [];
    const enabled = rules.filter(r => r.State === "ENABLED").length;
    sections.push(`  ${name}: ${rules.length} rules (${enabled} enabled)`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_event_rule_coverage for rule target analysis"], pagination };
};
