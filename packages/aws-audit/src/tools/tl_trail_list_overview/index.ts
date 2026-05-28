import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TrailListOverviewInput } from "./schema.js";
import { trailListOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TrailListOverviewInput,
  handler: trailListOverviewHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
