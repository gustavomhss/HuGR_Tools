import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbSecurityAuditInput } from "./schema.js";
import { dbSecurityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbSecurityAuditInput,
  handler: dbSecurityAuditHandler as ToolModule<unknown, RDSProvider>["handler"],
};
