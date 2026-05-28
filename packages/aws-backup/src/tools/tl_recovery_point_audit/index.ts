import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RecoveryPointAuditInput } from "./schema.js";
import { recoveryPointAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RecoveryPointAuditInput,
  handler: recoveryPointAuditHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
