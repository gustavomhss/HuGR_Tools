import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ReleaseRegressionAnalysisInput } from "./schema.js";
import { releaseRegressionAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ReleaseRegressionAnalysisInput,
  handler: releaseRegressionAnalysisHandler as ToolModule<unknown, SentryClient>["handler"],
};
