import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BackupVaultInventoryInput } from "./schema.js";
import { backupVaultInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BackupVaultInventoryInput,
  handler: backupVaultInventoryHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
