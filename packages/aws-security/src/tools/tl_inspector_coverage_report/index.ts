import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InspectorCoverageReportInput } from "./schema.js";
import { inspectorCoverageReportHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: InspectorCoverageReportInput,
  handler: inspectorCoverageReportHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
