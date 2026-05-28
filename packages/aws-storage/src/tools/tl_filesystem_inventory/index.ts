import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilesystemInventoryInput } from "./schema.js";
import { filesystemInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: FilesystemInventoryInput,
  handler: filesystemInventoryHandler as ToolModule<unknown, EFSClient>["handler"],
};
