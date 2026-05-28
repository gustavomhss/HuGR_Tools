import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CustomFieldSchemaCheckInput } from "./schema.js";
import { customFieldSchemaCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: CustomFieldSchemaCheckInput,
  handler: customFieldSchemaCheckHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
