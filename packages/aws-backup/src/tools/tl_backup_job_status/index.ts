import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BackupJobStatusInput } from "./schema.js";
import { backupJobStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BackupJobStatusInput,
  handler: backupJobStatusHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
