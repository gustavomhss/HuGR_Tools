import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ScimProvisioningHealthInput } from "./schema.js";
import { scimProvisioningHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ScimProvisioningHealthInput,
  handler: scimProvisioningHealthHandler as ToolModule<unknown, SentryClient>["handler"],
};
