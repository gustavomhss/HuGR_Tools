import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AlertNoiseAuditInput } from "./schema.js";
import { alertNoiseAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: AlertNoiseAuditInput,
  handler: alertNoiseAuditHandler as ToolModule<unknown, SentryClient>["handler"],
};
