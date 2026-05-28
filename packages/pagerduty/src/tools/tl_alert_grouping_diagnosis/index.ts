import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AlertGroupingDiagnosisInput } from "./schema.js";
import { alertGroupingDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: AlertGroupingDiagnosisInput,
  handler: alertGroupingDiagnosisHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
