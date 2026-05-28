import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import type { EventbridgeReplayStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListReplaysCommand } from "@aws-sdk/client-eventbridge";

export const eventbridgeReplayStatusHandler: (params: unknown, ctx: ToolContext<AwsMessagingProvider>) => Promise<ToolResult> = async (rawParams, ctx) => {
  const params = rawParams as unknown as EventbridgeReplayStatusParams;
  const input = params.event_source_arn ? { EventSourceArn: params.event_source_arn } : {};
  const resp = await ctx.provider.eventbridge.send(new ListReplaysCommand(input));
  const replays = resp.Replays ?? [];
  const sections: string[] = [];
  sections.push(`## EventBridge Replay Status (${replays.length})`);
  for (const r of replays) {
    const name = sanitizeForOutput(r.ReplayName ?? "");
    const state = sanitizeForOutput(r.State ?? "");
    sections.push(`  ${name}: ${state}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_eventbridge_bus_overview for bus-level overview"], pagination };
};
