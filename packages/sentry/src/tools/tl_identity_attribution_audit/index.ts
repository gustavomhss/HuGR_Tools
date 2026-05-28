import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IdentityAttributionAuditInput } from "./schema.js";
import { identityAttributionAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: IdentityAttributionAuditInput,
  handler: identityAttributionAuditHandler as ToolModule<unknown, SentryClient>["handler"],
};
