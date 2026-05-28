import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbBackupComplianceInput } from "./schema.js";
import { dbBackupComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbBackupComplianceInput,
  handler: dbBackupComplianceHandler as ToolModule<unknown, RDSClient>["handler"],
};
