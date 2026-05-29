import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilesystemBackupComplianceInput } from "./schema.js";
import { filesystemBackupComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FilesystemBackupComplianceInput,
  handler: filesystemBackupComplianceHandler as ToolModule<unknown, EFSProvider>["handler"],
};
