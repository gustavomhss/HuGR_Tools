import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeployRegressionReportInput } from "./schema.js";
import { deployRegressionReportHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: DeployRegressionReportInput,
  handler: deployRegressionReportHandler as ToolModule<unknown, SentryClient>["handler"],
};
