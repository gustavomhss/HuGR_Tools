import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbSecurityAuditInput } from "./schema.js";
import { dbSecurityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbSecurityAuditInput,
  handler: dbSecurityAuditHandler as ToolModule<unknown, RDSClient>["handler"],
};
