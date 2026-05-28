import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IntegrationHealthInspectorInput } from "./schema.js";
import { integrationHealthInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: IntegrationHealthInspectorInput,
  handler: integrationHealthInspectorHandler as ToolModule<unknown, SentryClient>["handler"],
};
