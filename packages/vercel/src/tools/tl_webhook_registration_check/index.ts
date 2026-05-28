import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WebhookRegistrationCheckInput } from "./schema.js";
import { webhookRegistrationCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: WebhookRegistrationCheckInput,
  handler: webhookRegistrationCheckHandler as ToolModule<unknown, VercelClient>["handler"],
};
