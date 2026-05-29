import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbBackupComplianceInput } from "./schema.js";
import { dbBackupComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbBackupComplianceInput,
  handler: dbBackupComplianceHandler as ToolModule<unknown, RDSProvider>["handler"],
};
