import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilesystemLifecyclePolicyInput } from "./schema.js";
import { filesystemLifecyclePolicyHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: FilesystemLifecyclePolicyInput,
  handler: filesystemLifecyclePolicyHandler as ToolModule<unknown, EFSClient>["handler"],
};
