import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FlagStaleAuditInput } from "./schema.js";
import { flagStaleAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: FlagStaleAuditInput,
  handler: flagStaleAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};
