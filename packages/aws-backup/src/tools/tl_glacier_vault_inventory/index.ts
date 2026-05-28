import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlacierVaultInventoryInput } from "./schema.js";
import { glacierVaultInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsBackupProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlacierVaultInventoryInput,
  handler: glacierVaultInventoryHandler as ToolModule<unknown, AwsBackupProvider>["handler"],
};
