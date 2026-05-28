import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BackupPlanComplianceInput } from "./schema.js";
import { backupPlanComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BackupPlanComplianceInput,
  handler: backupPlanComplianceHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
