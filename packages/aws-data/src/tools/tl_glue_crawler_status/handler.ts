import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { GlueCrawlerStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetCrawlersCommand } from "@aws-sdk/client-glue";

export const glueCrawlerStatusHandler = async (rawParams: GlueCrawlerStatusParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const response = await ctx.provider.glue.send(new GetCrawlersCommand({ MaxResults: Math.min(maxItems, 100) }));
  let crawlers = response.Crawlers ?? [];

  if (crawlers.length === 0) {
    throw noDataError("Glue crawlers", "this account/region");
  }

  if (params.name_filter) {
    const filter = params.name_filter.toLowerCase();
    crawlers = crawlers.filter(c => (c.Name ?? "").toLowerCase().includes(filter));
    if (crawlers.length === 0) {
      throw noDataError("Glue crawlers", `name_filter=${params.name_filter}`);
    }
  }

  // State distribution
  const stateCounts: Record<string, number> = {};
  for (const c of crawlers) {
    const state = c.State ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Glue Crawlers (${crawlers.length})`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts)) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  // Unhealthy crawlers warning
  const unhealthy = crawlers.filter(c =>
    c.LastCrawl?.Status === "FAILED" || c.LastCrawl?.Status === "CANCELLED",
  );
  if (unhealthy.length > 0) {
    sections.push(`WARNING: ${unhealthy.length} crawler(s) with FAILED/CANCELLED last crawl`);
    sections.push("");
  }

  const maxResults = getMaxResults("concise");
  const shown = crawlers.slice(0, maxResults);

  const headers = ["Name", "State", "Database", "Schedule", "LastStatus", "LogGroup", "ErrorMsg"];
  const rows = shown.map(c => {
    const lastCrawl = c.LastCrawl;
    const schedule = c.Schedule?.ScheduleExpression ?? "none";
    const shortSchedule = schedule.length > 30 ? schedule.slice(0, 27) + "..." : schedule;
    const errMsg = lastCrawl?.ErrorMessage ?? "";
    const shortErr = errMsg.length > 40 ? errMsg.slice(0, 37) + "..." : errMsg;

    return {
      Name: sanitizeForOutput(c.Name ?? ""),
      State: sanitizeForOutput(c.State ?? "UNKNOWN"),
      Database: sanitizeForOutput(c.DatabaseName ?? "N/A"),
      Schedule: sanitizeForOutput(shortSchedule),
      LastStatus: sanitizeForOutput(lastCrawl?.Status ?? "NEVER_RUN"),
      LogGroup: sanitizeForOutput(lastCrawl?.LogGroup ?? "N/A"),
      ErrorMsg: sanitizeForOutput(shortErr || "none"),
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, crawlers.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_glue_catalog_audit to inspect databases and tables populated by crawlers",
    "Use tl_glue_job_inventory to see ETL jobs that transform crawled data",
    ...(unhealthy.length > 0 ? [`${unhealthy.length} crawler(s) need attention — check LastCrawl error messages in CloudWatch`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
