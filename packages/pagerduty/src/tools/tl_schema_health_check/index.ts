import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SchemaHealthCheckInput } from "./schema.js";
import { schemaHealthCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: SchemaHealthCheckInput,
  handler: schemaHealthCheckHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
