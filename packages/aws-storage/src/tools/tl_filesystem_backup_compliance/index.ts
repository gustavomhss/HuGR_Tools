import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilesystemBackupComplianceInput } from "./schema.js";
import { filesystemBackupComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: FilesystemBackupComplianceInput,
  handler: filesystemBackupComplianceHandler as ToolModule<unknown, EFSClient>["handler"],
};
