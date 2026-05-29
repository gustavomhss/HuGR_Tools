import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilesystemThroughputModeInput } from "./schema.js";
import { filesystemThroughputModeHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FilesystemThroughputModeInput,
  handler: filesystemThroughputModeHandler as ToolModule<unknown, EFSProvider>["handler"],
};
