import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TrailEventSelectorsInput } from "./schema.js";
import { trailEventSelectorsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TrailEventSelectorsInput,
  handler: trailEventSelectorsHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
