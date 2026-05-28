import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StandardsComplianceReportInput } from "./schema.js";
import { standardsComplianceReportHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: StandardsComplianceReportInput,
  handler: standardsComplianceReportHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
