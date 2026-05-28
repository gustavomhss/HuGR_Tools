import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PerformanceReportInput } from "./schema.js";
import { performanceReportHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: PerformanceReportInput,
  handler: performanceReportHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
