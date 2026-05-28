import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ExtensionSetupTemplateInput } from "./schema.js";
import { extensionSetupTemplateHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: ExtensionSetupTemplateInput,
  handler: extensionSetupTemplateHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
